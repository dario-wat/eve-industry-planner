import { QueryTypes } from 'sequelize';
import { Service } from 'typedi';
import memoize from 'memoizee';
import {
  CompetitionSideRes,
  TopCause,
  TopChangeRes,
  TradeCompetitionRes,
  TradeCompetitionSideRes,
} from '@internal/shared';
import { MarketTopChange } from '../market_order_book/MarketTopChange';
import { DAY_MS } from '../../lib/time';
import {
  TopRecord,
  sideCompetition,
  topTenures,
  undercutHeatmap,
} from './competition';

export const COMPETITION_WINDOW_DAYS = 7;
const HEATMAP_DAYS = 28;
const RECENT_CHANGES = 50;
/** Week-long stats barely move between polls. */
const STATION_CACHE_MS = 10 * 60_000;

export type SidePair<T> = { buy: T; sell: T };

type TopChangeRow = {
  type_id: number;
  is_buy: number | boolean;
  observed_at: Date | string;
  order_id: number | string | null;
  price: number | null;
  cause: TopCause;
  new_order: number | boolean | null;
};

@Service()
export default class TradeCompetitionService {

  constructor() {
    this.genStationCompetition = memoize(this.genStationCompetition.bind(this), {
      normalizer: ([locationId, typeIds]: [number, readonly number[]]) =>
        `${locationId}:${typeIds.join(',')}`,
      promise: true,
      maxAge: STATION_CACHE_MS,
    });
  }

  /** Week stats for both sides of each type at a trading station, keyed by type. */
  public async genStationCompetition(
    locationId: number,
    typeIds: readonly number[],
  ): Promise<Map<number, SidePair<CompetitionSideRes | null>>> {
    const now = Date.now();
    const since = now - COMPETITION_WINDOW_DAYS * DAY_MS;
    const records = await this.genRecords(locationId, typeIds, since);
    const result = new Map<number, SidePair<CompetitionSideRes | null>>();
    for (const [typeId, sides] of records) {
      result.set(typeId, {
        buy: sideCompetition(sides.buy, true, since, now),
        sell: sideCompetition(sides.sell, false, since, now),
      });
    }
    return result;
  }

  /** Stats, heatmap, spells on top, and the latest changes for one type at a trading station. */
  public async genxItemCompetition(
    locationId: number,
    typeId: number,
  ): Promise<TradeCompetitionRes> {
    const now = Date.now();
    const statsSince = now - COMPETITION_WINDOW_DAYS * DAY_MS;
    const heatmapSince = now - HEATMAP_DAYS * DAY_MS;
    const sides = (await this.genRecords(locationId, [typeId], heatmapSince)).get(typeId)
      ?? { buy: [], sell: [] };
    const side = (records: TopRecord[], isBuy: boolean): TradeCompetitionSideRes => ({
      stats: sideCompetition(
        records.filter((record, i) => record.observedAt >= statsSince
          || (i + 1 < records.length && records[i + 1].observedAt > statsSince)),
        isBuy,
        statsSince,
        now,
      ),
      heatmap: undercutHeatmap(records, heatmapSince),
      tenures: topTenures(records, statsSince),
    });
    return {
      windowDays: COMPETITION_WINDOW_DAYS,
      heatmapDays: HEATMAP_DAYS,
      buy: side(sides.buy, true),
      sell: side(sides.sell, false),
      recent: [
        ...recentChanges(sides.buy, true),
        ...recentChanges(sides.sell, false),
      ].sort((a, b) => b.observedAt.localeCompare(a.observedAt)).slice(0, RECENT_CHANGES),
    };
  }

  /**
   * Each side's records since `since`, oldest first, led by the last record before it so the
   * top at `since` is known.
   */
  private async genRecords(
    locationId: number,
    typeIds: readonly number[],
    since: number,
  ): Promise<Map<number, SidePair<TopRecord[]>>> {
    const byType = new Map<number, SidePair<TopRecord[]>>();
    if (typeIds.length === 0) {
      return byType;
    }
    const sequelize = MarketTopChange.sequelize!;
    const table = MarketTopChange.tableName;
    const columns = 't.type_id, t.is_buy, t.observed_at, t.order_id, t.price, t.cause, t.new_order';
    const rows = await sequelize.query<TopChangeRow>(
      `SELECT ${columns} FROM ${table} t ` +
      'WHERE t.location_id = :locationId AND t.type_id IN (:typeIds) AND t.observed_at >= :since ' +
      `UNION ALL SELECT ${columns} FROM ${table} t JOIN (` +
      `SELECT type_id, is_buy, MAX(observed_at) AS observed_at FROM ${table} ` +
      'WHERE location_id = :locationId AND type_id IN (:typeIds) AND observed_at < :since ' +
      'GROUP BY type_id, is_buy' +
      ') before_window USING (type_id, is_buy, observed_at) WHERE t.location_id = :locationId',
      {
        replacements: { locationId, typeIds: [...typeIds], since: new Date(since) },
        type: QueryTypes.SELECT,
      },
    );
    for (const row of rows) {
      const typeId = Number(row.type_id);
      let sides = byType.get(typeId);
      if (sides === undefined) {
        sides = { buy: [], sell: [] };
        byType.set(typeId, sides);
      }
      (Number(row.is_buy) ? sides.buy : sides.sell).push({
        observedAt: new Date(row.observed_at).getTime(),
        orderId: row.order_id === null ? null : Number(row.order_id),
        price: row.price,
        cause: row.cause,
        newOrder: row.new_order === null ? null : Boolean(Number(row.new_order)),
      });
    }
    for (const sides of byType.values()) {
      sides.buy.sort((a, b) => a.observedAt - b.observedAt);
      sides.sell.sort((a, b) => a.observedAt - b.observedAt);
    }
    return byType;
  }
}

function recentChanges(records: readonly TopRecord[], isBuy: boolean): TopChangeRes[] {
  const start = Math.max(0, records.length - RECENT_CHANGES);
  return records.slice(start).map((record, i) => ({
    observedAt: new Date(record.observedAt).toISOString(),
    isBuy,
    cause: record.cause,
    orderId: record.orderId,
    price: record.price,
    previousPrice: start + i > 0 ? records[start + i - 1].price : null,
  }));
}
