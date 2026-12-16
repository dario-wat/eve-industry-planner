import { QueryTypes } from 'sequelize';
import { Service } from 'typedi';
import memoize from 'memoizee';
import { TradeFlowDayRes, TradeFlowWindowRes } from '@internal/shared';
import { MarketTradeDaily } from '../market_order_book/MarketTradeDaily';
import { SUMMARY_WINDOWS } from '../market_history/marketHistorySummaryMath';
import { utcDayStart } from './activityDays';
import {
  FLOW_SELECT,
  FlowRow,
  flowDays,
  flowWindow,
  windowFlows,
  windowStart,
} from './tradeFlow';

/** Full days only, so the result changes at most a few times a day. */
const FLOW_CACHE_MS = 10 * 60_000;
const RECENT_PRICE_DAYS = 3;
/** Fewer trades than this say little about the price. */
const MIN_RECENT_TRADES = 5;
/** A trade further below the day's average is a wide-range order filled in some remote system. */
const MIN_SHARE_OF_AVERAGE = 0.8;

@Service()
export default class TradeFlowService {

  constructor() {
    this.genFlows = memoize(this.genFlows.bind(this), {
      normalizer: ([typeIds]: [readonly number[]]) => typeIds.join(','),
      promise: true,
      maxAge: FLOW_CACHE_MS,
    });
  }

  /** Units per day on each side over each history window of full UTC days, keyed by type. */
  public async genFlows(
    typeIds: readonly number[],
  ): Promise<Map<number, TradeFlowWindowRes[]>> {
    if (typeIds.length === 0) {
      return new Map();
    }
    const today = utcDayStart(new Date()).getTime();
    const firstDay = await this.genFirstDay();
    const windows = SUMMARY_WINDOWS.map((days) => flowWindow(days, today, firstDay));
    const [smallest, middle, largest] = SUMMARY_WINDOWS;
    const rows = await this.genSelect<FlowRow>(
      `SELECT type_id, is_buy,
        CASE WHEN day >= :fromSmallest THEN ${smallest}
          WHEN day >= :fromMiddle THEN ${middle} ELSE ${largest} END AS bucket,
        ${FLOW_SELECT}
      FROM ${MarketTradeDaily.tableName}
      WHERE day >= :fromLargest AND day < :to AND type_id IN (:typeIds)
      GROUP BY type_id, is_buy, bucket`,
      {
        fromSmallest: windowStart(smallest, today),
        fromMiddle: windowStart(middle, today),
        fromLargest: windowStart(largest, today),
        to: windowStart(0, today),
        typeIds,
      },
    );
    return windowFlows(rows, windows);
  }

  /**
   * Average price paid to sell orders over the last 3 full UTC days and today, keyed by type.
   * Types with too few trades are left out.
   */
  public async genRecentSellPrices(typeIds: readonly number[]): Promise<Map<number, number>> {
    if (typeIds.length === 0) {
      return new Map();
    }
    const rows = await this.genSelect<{ type_id: number; price: number | null }>(
      `SELECT type_id,
        SUM(COALESCE(traded_isk, 0) + COALESCE(filled_isk, 0))
          / SUM(COALESCE(traded_volume, 0) + COALESCE(filled_volume, 0)) AS price
      FROM ${MarketTradeDaily.tableName}
      WHERE NOT is_buy AND day >= :from AND type_id IN (:typeIds)
      GROUP BY type_id
      HAVING SUM(COALESCE(fill_count, 0) + COALESCE(filled_count, 0)) >= :minTrades`,
      {
        from: windowStart(RECENT_PRICE_DAYS, utcDayStart(new Date()).getTime()),
        typeIds,
        minTrades: MIN_RECENT_TRADES,
      },
    );
    return new Map(rows.flatMap((row): [number, number][] =>
      (row.price === null ? [] : [[Number(row.type_id), Number(row.price)]])));
  }

  /**
   * Lowest price paid by a buy order and most units sold into buy orders in one day, over the last
   * `days` full UTC days and today, keyed by type. ESI's daily low misses some of these trades.
   */
  public async genRecentBuys(
    typeIds: readonly number[],
    days: number,
  ): Promise<Map<number, { low: number | null; bestDay: number }>> {
    if (typeIds.length === 0) {
      return new Map();
    }
    const rows = await this.genSelect<{
      type_id: number;
      low: number | null;
      best_day: number | string;
    }>(
      `SELECT type_id,
        MIN(CASE WHEN min_price >= :minShare * isk / units THEN min_price END) AS low,
        MAX(units) AS best_day
      FROM (
        SELECT type_id, min_price,
          COALESCE(traded_volume, 0) + filled_volume AS units,
          COALESCE(traded_isk, 0) + filled_isk AS isk
        FROM ${MarketTradeDaily.tableName}
        WHERE is_buy AND day >= :from AND type_id IN (:typeIds)
      ) AS days
      WHERE units > 0
      GROUP BY type_id`,
      {
        from: windowStart(days, utcDayStart(new Date()).getTime()),
        typeIds,
        minShare: MIN_SHARE_OF_AVERAGE,
      },
    );
    return new Map(rows.map((row) => [
      Number(row.type_id),
      { low: row.low === null ? null : Number(row.low), bestDay: Number(row.best_day) },
    ]));
  }

  /** Each of `dates` from the ledger's first day on. */
  public async genxItemFlowDays(
    typeId: number,
    dates: readonly string[],
  ): Promise<TradeFlowDayRes[]> {
    const first = await this.genFirstDay();
    const covered = first === null ? [] : dates.filter((date) => date >= first);
    if (covered.length === 0) {
      return [];
    }
    const rows = await this.genSelect<FlowRow>(
      `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, type_id, is_buy, ${FLOW_SELECT}
      FROM ${MarketTradeDaily.tableName}
      WHERE type_id = :typeId AND day >= :from
      GROUP BY day, type_id, is_buy`,
      { typeId, from: covered[0] },
    );
    return flowDays(rows, covered);
  }

  private async genFirstDay(): Promise<string | null> {
    const [{ first }] = await this.genSelect<{ first: string | null }>(
      `SELECT DATE_FORMAT(MIN(day), '%Y-%m-%d') AS first FROM ${MarketTradeDaily.tableName}`,
      {},
    );
    return first;
  }

  private async genSelect<T extends object>(
    sql: string,
    replacements: Record<string, unknown>,
  ): Promise<T[]> {
    return await MarketTradeDaily.sequelize!.query<T>(sql, {
      replacements,
      type: QueryTypes.SELECT,
    });
  }
}
