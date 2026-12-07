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
