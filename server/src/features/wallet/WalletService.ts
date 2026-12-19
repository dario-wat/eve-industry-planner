import {
  TradeFeeType,
  TransactionsPageRes,
  WalletTransactionsRes,
} from '@internal/shared';
import { col, fn, Op, WhereOptions } from 'sequelize';
import ActorContext from '../../core/actor_context/ActorContext';
import { Service } from 'typedi';
import EveSdeData from '../../core/sde/EveSdeData';
import { genQueryFlatPerCharacter } from '../../lib/eveUtil';
import StationService from '../../core/query/StationService';
import {
  BROKER_FEE_TYPES,
  brokerFeeRates,
  monthKey,
  salesTaxes,
  TRADE_FEE_TYPES,
} from './transactionFees';
import { CostTrade, FifoResult, fifoMatch } from './costBasis';
import { MarketOrderOpen } from '../market_order_book/MarketOrderOpen';
import { OrderFee } from './OrderFee';
import {
  LinkTrade,
  linkTradesToOrders,
  OrderFeeLink,
  orderFeeShares,
  SunkOrderFee,
} from './orderFees';
import { WalletJournalEntry } from './WalletJournalEntry';
import { WalletTransaction } from './WalletTransaction';

/** ESI timestamps, e.g. 2026-11-28T05:56:15Z. Both ends optional; `to` is exclusive. */
export type DateRange = { from: string | null; to: string | null };

@Service()
export default class WalletService {

  constructor(
    private readonly sdeData: EveSdeData,
    private readonly stationService: StationService,
  ) { }

  /** Wallet transactions for one item. */
  public async genWalletTransactionsForPage(
    actorContext: ActorContext,
    typeId: number | null = null,
  ): Promise<WalletTransactionsRes> {
    return (await this.genTransactions(
      actorContext,
      typeId === null ? {} : { type_id: typeId },
    )).map(([_characterId, transaction]) => transaction);
  }

  public async genTransactionsPage(
    actorContext: ActorContext,
    range: DateRange,
  ): Promise<TransactionsPageRes> {
    const characterIds = (await actorContext.genLoggedInLinkedCharacters())
      .map(character => character.characterId);
    if (characterIds.length === 0) {
      return { transactions: [], fees: [], sunkFees: [] };
    }
    const dateWhere = dateRangeWhere(range);
    const [transactions, journal, tradeFees] = await Promise.all([
      this.genTransactions(actorContext, dateWhere),
      WalletJournalEntry.findAll({
        where: { ...dateWhere, characterId: characterIds, ref_type: TRADE_FEE_TYPES },
      }),
      genTradeFees(characterIds),
    ]);
    const { saleCosts } = fifoFromTradeFees(tradeFees);
    const sunk = tradeFees.sunk.filter(fee => inRange(fee.date, range));
    const sunkLocationNames = await this.stationService.genAllStationNames(
      actorContext,
      sunk.map(fee => fee.locationId),
    );

    const fees = journal.map(entry => ({
      characterId: entry.characterId,
      date: entry.date,
      type: entry.ref_type as TradeFeeType,
      amount: -entry.amount,
    }));
    const feeTrades = transactions.map(([characterId, t]) => ({
      characterId,
      date: t.date,
      isBuy: t.isBuy,
      value: t.quantity * t.unitPrice,
    }));
    const taxes = salesTaxes(feeTrades, fees.filter(fee => fee.type === 'transaction_tax'));
    const brokerFees = transactions.map(([_characterId, t]) =>
      tradeFees.brokerFees.get(Number(t.transactionId)) ?? 0);

    return {
      transactions: transactions.map(([_characterId, t], i) => {
        const salesTax = taxes[i];
        const tradeBrokerFee = brokerFees[i];
        const cost = saleCosts.get(Number(t.transactionId));
        const profit = cost === undefined || cost.quantity === 0
          ? null
          : cost.quantity / t.quantity * (feeTrades[i].value - salesTax - tradeBrokerFee)
            - cost.cost;
        return {
          ...t,
          salesTax,
          brokerFee: tradeBrokerFee,
          profit,
          matchedQuantity: cost?.quantity ?? 0,
          matchedCost: cost?.cost ?? 0,
        };
      }),
      fees: fees.map(({ date, type, amount }) => ({ date, type, amount })),
      sunkFees: sunk.map(fee => ({
        date: fee.date,
        typeId: fee.typeId,
        name: this.sdeData.types[fee.typeId]?.name,
        locationName: sunkLocationNames[fee.locationId] ?? null,
        amount: fee.amount,
      })),
    };
  }

  /**
   * Cost basis over every personal trade of the characters. Over all history, not a date range:
   * stock bought before a range is sold in it, also across breaks in trading.
   */
  public async genFifo(characterIds: number[]): Promise<FifoResult> {
    return fifoFromTradeFees(await genTradeFees(characterIds));
  }

  private async genTransactions(
    actorContext: ActorContext,
    where: WhereOptions,
  ): Promise<[number, WalletTransactionsRes[number]][]> {
    const transactions = (await genQueryFlatPerCharacter(
      actorContext,
      character => character.getWalletTransactions({ where }),
    )).filter(([_, t]) => t.is_personal);

    const stationNames = await this.stationService.genAllStationNames(
      actorContext,
      transactions.map(([_, t]) => t.location_id),
    );

    return transactions.map(([character, t]) => [character.characterId, {
      transactionId: t.transaction_id,
      characterName: character.characterName,
      date: t.date,
      isBuy: t.is_buy,
      locationName: stationNames[t.location_id] ?? null,
      locationId: t.location_id,
      quantity: t.quantity,
      typeId: t.type_id,
      name: this.sdeData.types[t.type_id]?.name,
      categoryId: this.sdeData.categoryIdFromTypeId(t.type_id),
      unitPrice: t.unit_price,
    }]);
  }
}

function dateRangeWhere(range: DateRange): WhereOptions {
  if (range.from === null && range.to === null) {
    return {};
  }
  return {
    date: {
      ...(range.from === null ? {} : { [Op.gte]: range.from }),
      ...(range.to === null ? {} : { [Op.lt]: range.to }),
    },
  };
}

async function genMonthlyBrokerFees(characterIds: number[]): Promise<Map<string, number>> {
  const rows = await WalletJournalEntry.findAll({
    attributes: [
      'characterId',
      [fn('LEFT', col('date'), 7), 'month'],
      [fn('SUM', col('amount')), 'total'],
    ],
    where: { characterId: characterIds, ref_type: BROKER_FEE_TYPES },
    group: ['characterId', 'month'],
    raw: true,
  }) as unknown as MonthlyTotalRow[];
  return new Map(rows.map(row => [monthKey(row.characterId, row.month), -Number(row.total)]));
}

type TradeFees = {
  history: LinkTrade[];
  /** Per transaction ID. */
  brokerFees: Map<number, number>;
  sunk: SunkOrderFee[];
};

/**
 * Broker fees and structure tax per trade over all history. A fee tied to its order goes to that
 * order's fills by units, and the unfilled units' share is sunk once the order is gone. The
 * remaining fees of each character's month are spread over that month's trades with no order by
 * value.
 */
async function genTradeFees(characterIds: number[]): Promise<TradeFees> {
  const [feesByMonth, history, orderFees] = await Promise.all([
    genMonthlyBrokerFees(characterIds),
    genTradeHistory(characterIds),
    genOrderFees(characterIds),
  ]);
  const tradeOrders = linkTradesToOrders(history, orderFees);
  const openOrderIds = await genOpenOrderIds([...new Set(orderFees.map(fee => fee.orderId))]);
  const { tradeFees, sunk } = orderFeeShares(orderFees, history, tradeOrders, openOrderIds);

  const unlinkedFees = new Map(feesByMonth);
  for (const fee of orderFees) {
    const key = monthKey(fee.characterId, fee.date);
    unlinkedFees.set(key, Math.max((unlinkedFees.get(key) ?? 0) - fee.amount, 0));
  }
  const unlinkedTraded = new Map<string, number>();
  for (const trade of history.filter(t => !tradeOrders.has(t.transactionId))) {
    const key = monthKey(trade.characterId, trade.date);
    unlinkedTraded.set(key, (unlinkedTraded.get(key) ?? 0) + trade.quantity * trade.unitPrice);
  }
  const spread = brokerFeeRates(unlinkedFees, unlinkedTraded);

  return {
    history,
    brokerFees: new Map(history.map(trade => [
      trade.transactionId,
      tradeFees.get(trade.transactionId)
        ?? (tradeOrders.has(trade.transactionId)
          ? 0
          : spread({ ...trade, value: trade.quantity * trade.unitPrice })),
    ])),
    sunk,
  };
}

function fifoFromTradeFees({ history, brokerFees }: TradeFees): FifoResult {
  return fifoMatch(history.map((trade): CostTrade => ({
    ...trade,
    brokerFee: brokerFees.get(trade.transactionId) ?? 0,
  })));
}

async function genOrderFees(characterIds: number[]): Promise<OrderFeeLink[]> {
  const rows = await OrderFee.findAll({ where: { character_id: characterIds }, raw: true });
  return rows.map(row => ({
    journalId: Number(row.journal_id),
    characterId: Number(row.character_id),
    date: row.date,
    orderId: Number(row.order_id),
    typeId: Number(row.type_id),
    isBuy: Boolean(row.is_buy),
    locationId: Number(row.location_id),
    price: Number(row.price),
    volumeTotal: Number(row.volume_total),
    amount: Number(row.amount),
  }));
}

async function genOpenOrderIds(orderIds: number[]): Promise<Set<number>> {
  if (orderIds.length === 0) {
    return new Set();
  }
  const rows = await MarketOrderOpen.findAll({
    attributes: ['order_id'],
    where: { order_id: orderIds },
    raw: true,
  });
  return new Set(rows.map(row => Number(row.order_id)));
}

function inRange(date: string, range: DateRange): boolean {
  return (range.from === null || date >= range.from) && (range.to === null || date < range.to);
}

/** Every personal trade of the characters, lean, for cost basis. */
async function genTradeHistory(characterIds: number[]): Promise<LinkTrade[]> {
  const rows = await WalletTransaction.findAll({
    attributes: [
      'transaction_id', 'characterId', 'type_id', 'date', 'is_buy', 'quantity', 'unit_price',
    ],
    where: { characterId: characterIds, is_personal: true },
    raw: true,
  });
  return rows.map(row => ({
    transactionId: Number(row.transaction_id),
    characterId: Number(row.characterId),
    typeId: Number(row.type_id),
    date: row.date,
    isBuy: Boolean(row.is_buy),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
  }));
}

type MonthlyTotalRow = { characterId: number; month: string; total: string | number };
