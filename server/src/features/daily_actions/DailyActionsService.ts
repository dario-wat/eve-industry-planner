import { Op, QueryTypes } from 'sequelize';
import { Service } from 'typedi';
import { chain } from 'underscore';
import type { EsiMarketOrder } from 'eve-esi';
import {
  buyOrderReaches,
  competingOrders,
  DailyActionRes,
  DailyActionsRes,
  HoldingRes,
  TradeBookOrderRes,
  TradeStation,
} from '@internal/shared';
import { THE_FORGE, TRADE_LOCATIONS } from '../../const/IDs';
import { Account } from '../../core/account/Account';
import ActorContext from '../../core/actor_context/ActorContext';
import EsiQueryService from '../../core/esi/EsiQueryService';
import { EsiCharacter } from '../../core/esi/models/EsiCharacter';
import LocationNameService from '../../core/query/LocationNameService';
import StationService from '../../core/query/StationService';
import EveSdeData from '../../core/sde/EveSdeData';
import { DAY_MS } from '../../lib/time';
import CharacterContextService from '../character_context/CharacterContextService';
import { Trader } from '../character_context/characterTrading';
import FeeResolverService from '../fees/FeeResolverService';
import { MarketHistoryDaily } from '../market_history/MarketHistoryDaily';
import { MarketHistorySummary } from '../market_history/MarketHistorySummary';
import { bookOrderFromEsi, genStoredBook } from '../market_order_book/storedBook';
import TradeFlowService from '../trade/TradeFlowService';
import TradeSettingsService from '../trade_settings/TradeSettingsService';
import HoldingsService from '../wallet/HoldingsService';
import { DailyAction } from './DailyAction';
import {
  buyReturnPerDay,
  cancelDuplicates,
  decideOrder,
  DEFAULT_RETURN_PER_DAY,
  holdElsewhere,
  rankDecisions,
} from './decideOrder';
import { currentOrder, leadOrder, priceAfter, rangePosition } from './openOrders';

/** For flow, long enough that a one-off dump does not look like steady trade. */
const WINDOW_DAYS = 30;
const RISE_DAYS = 7;
/** Sell orders for less than this share of a day's sales say little about the price. */
const THIN_SELL_SHARE = 0.05;
const MODIFY_COOLDOWN_MS = 5 * 60_000;

type OwnOrder = { character: EsiCharacter; order: TradeBookOrderRes; volumeTotal: number };

type PriceRange = {
  type_id: number;
  /** Lowest single trade. */
  low30: number | null;
  average_low30: number | null;
  average_high30: number | null;
  average_low90: number | null;
  average_high90: number | null;
};

type MarketData = {
  station: TradeStation;
  book: Record<string, TradeBookOrderRes[]>;
  /** Every order of the account, including ones that do not trade at the station. */
  ownIds: ReadonlySet<number>;
  traders: Map<number, Trader | null>;
  holdings: Map<number, HoldingRes>;
  recentSellPrices: Map<number, number>;
  recentBuys: Awaited<ReturnType<TradeFlowService['genRecentBuys']>>;
  flows: Awaited<ReturnType<TradeFlowService['genFlows']>>;
  ranges: Map<number, PriceRange>;
  summaries: Map<number, MarketHistorySummary>;
  weekSummaries: Map<number, MarketHistorySummary>;
  locationNames: Record<number, string | null>;
};

export type DailyActionsSnapshot = {
  stored: { accountId: number; orders: number; actions: number }[];
  failed: { accountId: number; error: string }[];
};

@Service()
export default class DailyActionsService {

  constructor(
    private readonly sdeData: EveSdeData,
    private readonly esiQuery: EsiQueryService,
    private readonly stationService: StationService,
    private readonly locationNameService: LocationNameService,
    private readonly characterContextService: CharacterContextService,
    private readonly feeResolver: FeeResolverService,
    private readonly tradeSettingsService: TradeSettingsService,
    private readonly tradeFlowService: TradeFlowService,
    private readonly holdingsService: HoldingsService,
  ) { }

  /** The selected characters' actions. Also saves them, to judge the advice later. */
  public async genxActionsForPage(actorContext: ActorContext): Promise<DailyActionsRes> {
    const result = await this.genxActions(actorContext);
    try {
      await this.genxSave(result.actions);
    } catch (error) {
      console.error('Saving daily actions failed', error);
    }
    const selected = new Set(
      (await actorContext.genSelectedCharacters()).map((character) => character.characterId),
    );
    return {
      ...result,
      actions: result.actions.filter((action) => selected.has(action.characterId)),
    };
  }

  public async genxSnapshotAll(): Promise<DailyActionsSnapshot> {
    const result: DailyActionsSnapshot = { stored: [], failed: [] };
    for (const { id: accountId } of await Account.findAll()) {
      const actorContext = new ActorContext(accountId);
      if ((await actorContext.genLoggedInLinkedCharacters()).length === 0) {
        continue;
      }
      try {
        const { actions, failedCharacters } = await this.genxActions(actorContext);
        await this.genxSave(actions);
        result.stored.push({
          accountId,
          orders: actions.length,
          actions: actions.filter((action) => action.action !== 'hold').length,
        });
        if (failedCharacters.length > 0) {
          result.failed.push({
            accountId,
            error: `${failedCharacters.length} character(s) could not be read`,
          });
        }
      } catch (error) {
        console.error(`Daily actions failed for account ${accountId}`, error);
        result.failed.push({
          accountId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return result;
  }

  /**
   * Covers every logged-in character whatever the selection, so that none of the account's own
   * orders count as competition.
   */
  private async genxActions(actorContext: ActorContext): Promise<DailyActionsRes> {
    const characters = await actorContext.genLoggedInLinkedCharacters();
    const { esiOrders, failedCharacters } = await this.genOrders(characters);
    const typeIds = chain(esiOrders).map(({ order }) => order.typeId).uniq().value();

    const [
      station,
      stored,
      traders,
      holdings,
      flows,
      recentSellPrices,
      recentBuys,
      ranges,
      summaries,
      weekSummaries,
      locationNames,
    ] = await Promise.all([
      this.tradeSettingsService.genxTradingStation(actorContext),
      genStoredBook(typeIds),
      this.characterContextService.genTraders(characters),
      this.holdingsService.genxHoldings(actorContext),
      this.tradeFlowService.genFlows(typeIds),
      this.tradeFlowService.genRecentSellPrices(typeIds),
      this.tradeFlowService.genRecentBuys(typeIds, WINDOW_DAYS),
      this.genPriceRanges(typeIds),
      this.genSummaries(typeIds, WINDOW_DAYS),
      this.genSummaries(typeIds, RISE_DAYS),
      this.locationNameService.genShortNames(
        actorContext,
        esiOrders.map(({ order }) => order.locationId),
      ),
    ]);

    const bookById = new Map(stored.orders.map((order) => [order.orderId, order]));
    const ownOrders = esiOrders.flatMap(({ order, ...rest }): OwnOrder[] => {
      const current = currentOrder(
        order,
        bookById.get(order.orderId),
        TRADE_LOCATIONS.includes(order.locationId),
        stored.observedAt,
      );
      return current === null ? [] : [{ ...rest, order: current }];
    });
    const market: MarketData = {
      station,
      book: chain(stored.orders).groupBy('typeId').value(),
      ownIds: new Set(esiOrders.map(({ order }) => order.orderId)),
      traders,
      holdings: new Map(holdings.holdings.map((holding) => [holding.typeId, holding])),
      flows,
      recentSellPrices,
      recentBuys,
      ranges,
      summaries,
      weekSummaries,
      locationNames,
    };
    const ladders = chain(ownOrders)
      .map(({ order }) => order)
      .filter((order) => tradesAt(order, station))
      .groupBy(ladderKey)
      .value();
    const now = Date.now();
    const ordersByItem = Object.entries(
      chain(ownOrders).groupBy(({ order }) => ladderKey(order)).value(),
    );
    const decideAll = (returnPerDay: number) => ordersByItem.flatMap(([key, owns]) =>
      cancelDuplicates(
        owns.map((own) => this.action(own, ladders[key] ?? [], market, returnPerDay, now)),
        returnPerDay,
      ));
    // What the buys earn depends on their new prices, so a first pass works that out.
    const returnPerDay = buyReturnPerDay(decideAll(DEFAULT_RETURN_PER_DAY));
    return {
      observedAt: stored.observedAt,
      actions: rankDecisions(decideAll(returnPerDay)),
      failedCharacters: [...new Set([...failedCharacters, ...holdings.failedCharacters])],
    };
  }

  private async genOrders(
    characters: EsiCharacter[],
  ): Promise<{ esiOrders: OwnOrder[]; failedCharacters: string[] }> {
    const failedCharacters: string[] = [];
    const perCharacter = await Promise.all(characters.map(async (character) => {
      try {
        const orders = await this.esiQuery.genxCharacterMarketOrders(character.characterId);
        return orders
          .filter((order) => !order.is_corporation)
          .map((order) => ({
            character,
            order: this.asBookOrder(order),
            volumeTotal: order.volume_total,
          }));
      } catch (error) {
        console.error(`Orders failed for ${character.characterId}`, error);
        failedCharacters.push(character.characterName);
        return [];
      }
    }));
    return { esiOrders: perCharacter.flat(), failedCharacters };
  }

  /** `ladder` is the account's orders for the item and side at the station, this one included. */
  private action(
    { character, order, volumeTotal }: OwnOrder,
    ladder: readonly TradeBookOrderRes[],
    market: MarketData,
    returnPerDay: number,
    now: number,
  ): DailyActionRes {
    const { typeId, isBuy } = order;
    const { station } = market;
    const book = market.book[typeId] ?? [];
    const buys = competingOrders(book, station, 'buy');
    const sells = competingOrders(book, station, 'sell');
    const bestBuy = buys[0]?.price ?? null;
    const bestSell = sells[0]?.price ?? null;
    const price = bestBuy !== null && bestSell !== null
      ? (bestBuy + bestSell) / 2
      : bestBuy ?? bestSell;
    const range = market.ranges.get(typeId);
    const summary = market.summaries.get(typeId);
    const holding = market.holdings.get(typeId);
    const unitCost = holding === undefined || holding.units === 0
      ? null
      : holding.cost / holding.units;
    const flow = market.flows.get(typeId)?.find((window) => window.windowDays === WINDOW_DAYS);
    const [sideFlow, exitFlow] = isBuy ? [flow?.buy, flow?.sell] : [flow?.sell, flow?.buy];
    const trader = market.traders.get(character.characterId) ?? null;
    const rates = (locationId: number) =>
      (trader === null ? null : this.feeResolver.feeRates(trader, locationId));

    const competing = (isBuy ? buys : sells).filter((other) => !market.ownIds.has(other.orderId));
    const recentBuys = market.recentBuys.get(typeId);
    const lows = [range?.low30, recentBuys?.low]
      .filter((low): low is number => low !== null && low !== undefined);

    const decision = tradesAt(order, station)
      ? decideOrder({
        isBuy,
        price: order.price,
        volumeRemain: order.volumeRemain,
        volumeTotal,
        issued: order.issued,
        competing,
        own: ladder.filter((other) => other.orderId !== order.orderId),
        isLead: leadOrder(ladder, competing[0]?.price ?? null)?.orderId === order.orderId,
        rates: rates(order.locationId),
        sellRates: rates(station.locationId),
        flow: sideFlow?.units ?? 0,
        exitFlow: exitFlow?.units ?? 0,
        bestSell: priceAfter(sells, (flow?.sell.units ?? 0) * THIN_SELL_SHARE),
        recentSellPrice: market.recentSellPrices.get(typeId) ?? null,
        unitCost,
        heldUnits: holding?.units ?? 0,
        stockAgeDays: holding === undefined || holding.oldestDate === null
          ? null
          : (now - Date.parse(holding.oldestDate)) / DAY_MS,
        low30: lows.length === 0 ? null : Math.min(...lows),
        bestBuyDay: recentBuys?.bestDay ?? 0,
        usualHigh: summary?.median_high ?? null,
        priceChange7: market.weekSummaries.get(typeId)?.price_change ?? null,
      }, returnPerDay)
      : holdElsewhere(order.volumeRemain * (isBuy ? order.price : unitCost ?? order.price));
    const cooldownEnd = Date.parse(order.issued) + MODIFY_COOLDOWN_MS;
    return {
      ...decision,
      orderId: order.orderId,
      characterId: character.characterId,
      characterName: character.characterName,
      typeId,
      name: this.sdeData.types[typeId]?.name ?? String(typeId),
      categoryId: this.sdeData.categoryIdFromTypeId(typeId),
      isBuy,
      locationName: market.locationNames[order.locationId] ?? null,
      price: order.price,
      volumeRemain: order.volumeRemain,
      cooldownUntil: cooldownEnd > now ? new Date(cooldownEnd).toISOString() : null,
      range30: rangePosition(price, range?.average_low30 ?? null, range?.average_high30 ?? null),
      range90: rangePosition(price, range?.average_low90 ?? null, range?.average_high90 ?? null),
    };
  }

  private asBookOrder(order: EsiMarketOrder): TradeBookOrderRes {
    return bookOrderFromEsi(
      order,
      order.system_id ?? this.stationService.knownSystemId(order.location_id) ?? 0,
    );
  }

  private async genPriceRanges(typeIds: readonly number[]): Promise<Map<number, PriceRange>> {
    if (typeIds.length === 0) {
      return new Map();
    }
    const since = (days: number) =>
      new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
    const rows = await MarketHistoryDaily.sequelize!.query<PriceRange>(
      `SELECT type_id,
        MIN(CASE WHEN date >= :since30 THEN lowest END) AS low30,
        MIN(CASE WHEN date >= :since30 THEN average END) AS average_low30,
        MAX(CASE WHEN date >= :since30 THEN average END) AS average_high30,
        MIN(average) AS average_low90,
        MAX(average) AS average_high90
      FROM ${MarketHistoryDaily.tableName}
      WHERE region_id = :regionId AND type_id IN (:typeIds) AND date >= :since90
      GROUP BY type_id`,
      {
        replacements: { regionId: THE_FORGE, typeIds, since30: since(30), since90: since(90) },
        type: QueryTypes.SELECT,
      },
    );
    return new Map(rows.map((row) => [Number(row.type_id), row]));
  }

  private async genSummaries(
    typeIds: readonly number[],
    windowDays: number,
  ): Promise<Map<number, MarketHistorySummary>> {
    const rows = await MarketHistorySummary.findAll({
      where: {
        region_id: THE_FORGE,
        window_days: windowDays,
        type_id: { [Op.in]: [...typeIds] },
      },
    });
    return new Map(rows.map((row) => [Number(row.type_id), row]));
  }

  private async genxSave(actions: readonly DailyActionRes[]): Promise<void> {
    const decidedAt = new Date();
    const day = decidedAt.toISOString().slice(0, 10);
    await DailyAction.bulkCreate(
      actions.map((action) => ({
        day,
        order_id: action.orderId,
        action: action.action,
        decided_at: decidedAt,
        character_id: action.characterId,
        type_id: action.typeId,
        is_buy: action.isBuy,
        reason: action.reason,
        flags: action.flags,
        price: action.price,
        best_price: action.bestPrice,
        volume_remain: action.volumeRemain,
        capital: action.capital,
        units_ahead: action.current?.unitsAhead ?? null,
        days_to_fill: action.current?.daysToFill ?? null,
        profit: action.current?.profit ?? null,
        new_price: action.target?.price ?? null,
        new_days_to_fill: action.target?.daysToFill ?? null,
        new_profit: action.target?.profit ?? null,
        fee: action.fee,
        gain: action.gain,
      })),
      { ignoreDuplicates: true },
    );
  }
}

function tradesAt(order: TradeBookOrderRes, station: TradeStation): boolean {
  return order.isBuy ? buyOrderReaches(order, station) : order.locationId === station.locationId;
}

const ladderKey = (order: TradeBookOrderRes) => `${order.typeId}:${order.isBuy}`;
