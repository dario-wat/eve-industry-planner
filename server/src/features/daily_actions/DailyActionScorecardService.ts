import { Op, QueryTypes } from 'sequelize';
import { Service } from 'typedi';
import { DailyActionScorecardRes, ScoredAdviceRes } from '@internal/shared';
import ActorContext from '../../core/actor_context/ActorContext';
import EveSdeData from '../../core/sde/EveSdeData';
import { DAY_MS } from '../../lib/time';
import { MarketOrderClose } from '../market_order_book/MarketOrderClose';
import { MarketOrderEvent } from '../market_order_book/MarketOrderEvent';
import { MarketOrderOpen } from '../market_order_book/MarketOrderOpen';
import { WalletTransaction } from '../wallet/WalletTransaction';
import { DailyAction } from './DailyAction';
import {
  MarketTrade,
  OrderEnd,
  OrderHistory,
  scoreAdvice,
  summarizeScores,
} from './scoreAdvice';

const SCORE_DAYS = 21;
/** Your fill at a vanished order's price this soon before it left the book was that order. */
const FILL_MATCH_MS = 30 * 60_000;

type CloseRow = Pick<
  MarketOrderClose,
  'order_id' | 'first_missed_at' | 'outcome' | 'price' | 'volume_remain' | 'type_id' | 'is_buy'
>;

@Service()
export default class DailyActionScorecardService {

  constructor(
    private readonly sdeData: EveSdeData,
  ) { }

  /** The selected characters' saved advice of the last 21 days, judged by what followed. */
  public async genxScorecard(actorContext: ActorContext): Promise<DailyActionScorecardRes> {
    const characterIds = (await actorContext.genSelectedCharacters())
      .map((character) => character.characterId);
    const from = new Date(Date.now() - SCORE_DAYS * DAY_MS).toISOString().slice(0, 10);
    const advice = characterIds.length === 0 ? [] : await DailyAction.findAll({
      where: { character_id: characterIds, day: { [Op.gte]: from } },
      order: [['decided_at', 'DESC']],
      raw: true,
    });
    if (advice.length === 0) {
      return { from, dataUntil: null, summary: [], advice: [] };
    }
    const orderIds = [...new Set(advice.map((row) => Number(row.order_id)))];
    const since = new Date(Math.min(...advice.map((row) => new Date(row.decided_at).getTime())));
    const cancelSides = new Set(advice
      .filter((row) => row.action === 'cancel')
      .map((row) => sideKey(Number(row.type_id), Boolean(row.is_buy))));

    const [events, closes, openIds, fills, trades, dataUntil] = await Promise.all([
      MarketOrderEvent.findAll({
        attributes: ['order_id', 'observed_at', 'kind', 'price', 'volume_delta'],
        where: { order_id: orderIds, kind: ['repriced', 'traded'] },
        order: [['observed_at', 'ASC']],
        raw: true,
      }),
      MarketOrderClose.findAll({
        attributes: [
          'order_id',
          'first_missed_at',
          'outcome',
          'price',
          'volume_remain',
          'type_id',
          'is_buy',
        ],
        where: { order_id: orderIds },
        raw: true,
      }),
      this.genOpenOrderIds(orderIds),
      WalletTransaction.findAll({
        attributes: ['date', 'is_buy', 'type_id', 'unit_price', 'quantity'],
        where: {
          characterId: characterIds,
          date: { [Op.gte]: since.toISOString() },
          type_id: [...new Set(advice.map((row) => Number(row.type_id)))],
        },
        raw: true,
      }),
      this.genMarketTrades(cancelSides, since, new Set(orderIds)),
      this.genDataUntil(),
    ]);

    const histories = new Map<number, OrderHistory>();
    const historyOf = (orderId: number) => {
      let history = histories.get(orderId);
      if (history === undefined) {
        history = { changes: [], end: null };
        histories.set(orderId, history);
      }
      return history;
    };
    for (const event of events) {
      const at = new Date(event.observed_at).getTime();
      historyOf(Number(event.order_id)).changes = [
        ...historyOf(Number(event.order_id)).changes,
        event.kind === 'repriced'
          ? { at, kind: 'repriced', price: Number(event.price) }
          : { at, kind: 'traded', units: Number(event.volume_delta ?? 0) },
      ];
    }
    const latestClose = new Map<number, CloseRow>();
    for (const close of closes) {
      const orderId = Number(close.order_id);
      const seen = latestClose.get(orderId);
      if (seen === undefined || close.first_missed_at > seen.first_missed_at) {
        latestClose.set(orderId, close);
      }
    }
    for (const [orderId, close] of latestClose) {
      if (!openIds.has(orderId)) {
        historyOf(orderId).end = closeEnd(close, fills);
      }
    }
    for (const orderId of openIds) {
      historyOf(orderId);
    }

    const until = dataUntil?.getTime() ?? Date.now();
    const scored = advice.map((row): ScoredAdviceRes & { filledAll: (number | null)[] } => {
      const typeId = Number(row.type_id);
      const isBuy = Boolean(row.is_buy);
      const score = scoreAdvice(
        {
          decidedAt: new Date(row.decided_at).getTime(),
          action: row.action,
          reason: row.reason,
          isBuy,
          price: Number(row.price),
          volumeRemain: Number(row.volume_remain),
          daysToFill: numberOrNull(row.days_to_fill),
          newPrice: numberOrNull(row.new_price),
          newDaysToFill: numberOrNull(row.new_days_to_fill),
        },
        histories.get(Number(row.order_id)) ?? null,
        trades.get(sideKey(typeId, isBuy)) ?? [],
        until,
      );
      const [filled1, filled3, filled7] = score.filled;
      return {
        day: String(row.day),
        decidedAt: new Date(row.decided_at).toISOString(),
        orderId: Number(row.order_id),
        characterId: Number(row.character_id),
        typeId,
        name: this.sdeData.types[typeId]?.name ?? String(typeId),
        isBuy,
        action: row.action,
        reason: row.reason,
        price: Number(row.price),
        newPrice: numberOrNull(row.new_price),
        volumeRemain: Number(row.volume_remain),
        gain: numberOrNull(row.gain),
        taken: score.taken,
        takenPrice: score.takenPrice,
        followed: score.followed,
        predictedDays: score.predictedDays,
        filled1,
        filled3,
        filled7,
        daysToFull: score.daysToFull,
        onTime: score.onTime,
        priceReached: score.priceReached,
        filledAll: score.filled,
      };
    });
    return {
      from,
      dataUntil: dataUntil?.toISOString() ?? null,
      summary: summarizeScores(scored.map((row) => ({ ...row, filled: row.filledAll }))),
      advice: scored.map(({ filledAll: _filledAll, ...row }) => row),
    };
  }

  private async genOpenOrderIds(orderIds: readonly number[]): Promise<Set<number>> {
    const rows = await MarketOrderOpen.findAll({
      attributes: ['order_id'],
      where: { order_id: [...orderIds], missing: false },
      raw: true,
    });
    return new Set(rows.map((row) => Number(row.order_id)));
  }

  /** Fills of other orders on each side that had a cancel advised, from the book and its closes. */
  private async genMarketTrades(
    sides: ReadonlySet<string>,
    since: Date,
    ownIds: ReadonlySet<number>,
  ): Promise<Map<string, MarketTrade[]>> {
    const trades = new Map<string, MarketTrade[]>();
    if (sides.size === 0) {
      return trades;
    }
    const typeIds = [...new Set([...sides].map((key) => Number(key.split(':')[0])))];
    const [traded, filled] = await Promise.all([
      MarketOrderEvent.findAll({
        attributes: ['order_id', 'type_id', 'is_buy', 'price', 'observed_at'],
        where: { type_id: typeIds, kind: 'traded', observed_at: { [Op.gte]: since } },
        raw: true,
      }),
      MarketOrderClose.findAll({
        attributes: ['order_id', 'type_id', 'is_buy', 'price', 'first_missed_at'],
        where: { type_id: typeIds, outcome: 'filled', first_missed_at: { [Op.gte]: since } },
        raw: true,
      }),
    ]);
    const add = (orderId: number, typeId: number, isBuy: boolean, price: number, at: Date) => {
      const key = sideKey(typeId, isBuy);
      if (!sides.has(key) || ownIds.has(orderId)) {
        return;
      }
      trades.set(key, [...(trades.get(key) ?? []), { at: new Date(at).getTime(), price }]);
    };
    for (const row of traded) {
      add(Number(row.order_id), Number(row.type_id), Boolean(row.is_buy), row.price,
        row.observed_at);
    }
    for (const row of filled) {
      add(Number(row.order_id), Number(row.type_id), Boolean(row.is_buy), row.price,
        row.first_missed_at);
    }
    return trades;
  }

  private async genDataUntil(): Promise<Date | null> {
    const [row] = await MarketOrderEvent.sequelize!.query<{ at: Date | string | null }>(
      `SELECT MAX(observed_at) AS at FROM ${MarketOrderEvent.tableName}`,
      { type: QueryTypes.SELECT },
    );
    return row?.at === null || row?.at === undefined ? null : new Date(row.at);
  }
}

type WalletFill =
  Pick<WalletTransaction, 'date' | 'is_buy' | 'type_id' | 'unit_price' | 'quantity'>;

const sideKey = (typeId: number, isBuy: boolean) => `${typeId}:${Number(isBuy)}`;

const numberOrNull = (value: number | string | null) => (value === null ? null : Number(value));

/**
 * The book's guess at why an order left, settled by your own wallet where it can be: fills at the
 * order's price in the half hour before it was missed that cover what was left mean it filled.
 */
function closeEnd(
  close: CloseRow,
  fills: readonly WalletFill[],
): OrderEnd {
  const at = new Date(close.first_missed_at).getTime();
  if (close.outcome === 'filled' || close.outcome === 'cancelled' || close.outcome === 'expired') {
    return { at, outcome: close.outcome };
  }
  const units = fills
    .filter((fill) => Number(fill.type_id) === Number(close.type_id)
      && Boolean(fill.is_buy) === Boolean(close.is_buy)
      && fill.unit_price === close.price
      && Date.parse(fill.date) <= at
      && Date.parse(fill.date) > at - FILL_MATCH_MS)
    .reduce((total, fill) => total + Number(fill.quantity), 0);
  return { at, outcome: units >= Number(close.volume_remain) ? 'filled' : 'unknown' };
}
