import { Service } from 'typedi';
import { Op, QueryTypes, Sequelize, Transaction } from 'sequelize';
import { chunk } from 'underscore';
import { addIsoDays } from '@internal/shared';
import { THE_FORGE } from '../../const/IDs';
import { MarketHistoryDaily } from '../market_history/MarketHistoryDaily';
import {
  BUDGET_FILL_SCORE,
  CANCELLED_SCORE,
  CLOSE_RULE_VERSION,
  CloseOutcome,
  FILLED_SCORE,
  ScorableClose,
  outcomeFromScore,
  scoreClose,
} from './closeScore';
import { MarketOrderClose } from './MarketOrderClose';
import { MarketTradeDaily } from './MarketTradeDaily';
import { genTypeVolumes } from './typeVolumes';

const WRITE_CHUNK = 1000;
/** A close resolves one poll after its first miss; failed polls can stretch that. */
const FIRST_MISS_LOOKBACK_HOURS = 6;
/** A miss this soon after midnight may be a fill from the day before. */
const NO_TRADES_MARGIN_MINUTES = 30;

export type CloseAdjustment = 'budget_fill' | 'over_budget' | 'no_history' | 'no_trades';

type CloseRow = ScorableClose & {
  order_id: number | string;
  type_id: number;
  first_missed_at: Date;
};

type Decision = {
  orderId: number;
  score: number;
  reason: string;
  outcome: CloseOutcome;
  adjustment: CloseAdjustment | null;
};

export type TradeReconcileResult = {
  day: string;
  closes: number;
  historyTypes: number;
  outcomes: Record<CloseOutcome, number>;
  adjustments: Record<CloseAdjustment, number>;
};

/**
 * Re-scores one day's ambiguous closes and caps what may count as filled with the
 * day's ESI history: per type, filled closes plus partial fills can't exceed the
 * traded volume. A synced type with no history row and no partial fills seen had
 * no trades, so its closes were cancelled. Then rebuilds that day's filled and
 * cancelled rollup columns.
 */
@Service()
export default class TradeReconcileService {
  constructor(private readonly sequelize: Sequelize) {}

  public async genxReconcileDay(day: string): Promise<TradeReconcileResult> {
    const historyByType = await this.genHistoryVolumes(day);
    if (historyByType.size === 0) {
      throw new Error(`No The Forge history stored for ${day} yet`);
    }
    const closes = await this.genAmbiguousCloses(day);
    const volumes = await genTypeVolumes(closes.map((close) => close.type_id));
    const tradedByType = await this.genPartialFills(day);
    const quietFrom = new Date(dayBounds(day).start.getTime() + NO_TRADES_MARGIN_MINUTES * 60_000);

    const scored = closes.map((close) => ({
      close,
      ...scoreClose(close, volumes.get(close.type_id)),
    }));
    const decisions: Decision[] = [];
    const byType = new Map<number, typeof scored>();
    for (const item of scored) {
      const group = byType.get(item.close.type_id) ?? [];
      group.push(item);
      byType.set(item.close.type_id, group);
    }

    for (const [typeId, items] of byType) {
      const history = historyByType.get(typeId);
      if (history === undefined) {
        // ESI skips a day with no trades, but very rarely also one that had trades
        // (about 1 in 2,000 busy types a day); seeing partial fills rules that out.
        const noTrades = volumes.has(typeId) && (tradedByType.get(typeId) ?? 0) === 0;
        for (const item of items) {
          if (noTrades && new Date(item.close.first_missed_at) >= quietFrom) {
            decisions.push(decision(item, 'cancelled', 'no_trades'));
          } else {
            decisions.push(decision(item, outcomeFromScore(item.score), 'no_history'));
          }
        }
        continue;
      }
      let budget = Math.max(0, history - (tradedByType.get(typeId) ?? 0));
      const ranked = [...items].sort((left, right) =>
        right.score - left.score
        || Number(left.close.volume_remain) - Number(right.close.volume_remain));
      for (const item of ranked) {
        const volume = Number(item.close.volume_remain);
        if (item.score <= CANCELLED_SCORE) {
          decisions.push(decision(item, 'cancelled', null));
        } else if (item.score >= BUDGET_FILL_SCORE && volume <= budget) {
          budget -= volume;
          decisions.push(decision(
            item,
            'filled',
            item.score >= FILLED_SCORE ? null : 'budget_fill',
          ));
        } else if (item.score >= FILLED_SCORE) {
          decisions.push(decision(item, 'unknown', 'over_budget'));
        } else {
          decisions.push(decision(item, 'unknown', null));
        }
      }
    }

    await this.sequelize.transaction(async (transaction) => {
      await this.genWriteDecisions(decisions, transaction);
      await this.genRebuildRollup(day, transaction);
    });

    return {
      day,
      closes: closes.length,
      historyTypes: historyByType.size,
      outcomes: tally(decisions.map((item) => item.outcome), ['filled', 'cancelled', 'unknown']),
      adjustments: tally(
        decisions.flatMap((item) => (item.adjustment === null ? [] : [item.adjustment])),
        ['budget_fill', 'over_budget', 'no_history', 'no_trades'],
      ),
    };
  }

  private async genHistoryVolumes(day: string): Promise<Map<number, number>> {
    const rows = await MarketHistoryDaily.findAll({
      attributes: ['type_id', 'volume'],
      where: { region_id: THE_FORGE, date: day },
      raw: true,
    }) as unknown as { type_id: number; volume: number | string | null }[];
    return new Map(rows.map((row) => [row.type_id, Number(row.volume ?? 0)]));
  }

  /** Partial fills on both sides of the book, per type. */
  private async genPartialFills(day: string): Promise<Map<number, number>> {
    const rows = await MarketTradeDaily.findAll({
      attributes: ['type_id', 'traded_volume'],
      where: { day },
      raw: true,
    }) as unknown as { type_id: number; traded_volume: number | string | null }[];
    const byType = new Map<number, number>();
    for (const row of rows) {
      byType.set(row.type_id, (byType.get(row.type_id) ?? 0) + Number(row.traded_volume ?? 0));
    }
    return byType;
  }

  private async genAmbiguousCloses(day: string): Promise<CloseRow[]> {
    const { start, end } = dayBounds(day);
    return await MarketOrderClose.findAll({
      attributes: [
        'order_id',
        'type_id',
        'first_missed_at',
        'is_buy',
        'price',
        'volume_remain',
        'volume_total',
        'better_orders_before',
        'poll_missed_count',
        'poll_traded_volume',
        'survivor_order_id',
        'relist_order_id',
      ],
      where: {
        status: 'ambiguous',
        first_missed_at: {
          [Op.gte]: new Date(start.getTime() - FIRST_MISS_LOOKBACK_HOURS * 3600_000),
          [Op.lt]: end,
        },
        resolved_at: { [Op.gte]: start, [Op.lt]: end },
      },
      raw: true,
    }) as unknown as CloseRow[];
  }

  private async genWriteDecisions(
    decisions: readonly Decision[],
    transaction: Transaction,
  ): Promise<void> {
    const groups = new Map<string, Decision[]>();
    for (const item of decisions) {
      const key = `${item.score}|${item.reason}|${item.outcome}|${item.adjustment ?? ''}`;
      const group = groups.get(key) ?? [];
      group.push(item);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const { score, reason, outcome, adjustment } = group[0];
      for (const ids of chunk(group.map((item) => item.orderId), WRITE_CHUNK)) {
        await MarketOrderClose.update(
          { score, reason, outcome, adjustment, rule_version: CLOSE_RULE_VERSION },
          { where: { order_id: { [Op.in]: ids }, status: 'ambiguous' }, transaction },
        );
      }
    }
  }

  private async genRebuildRollup(day: string, transaction: Transaction): Promise<void> {
    const { start, end } = dayBounds(day);
    await MarketTradeDaily.update(
      {
        filled_volume: 0,
        filled_isk: 0,
        filled_count: 0,
        cancelled_volume: 0,
        cancelled_count: 0,
      },
      { where: { day }, transaction },
    );
    await this.sequelize.query(
      `INSERT INTO ${MarketTradeDaily.tableName} ` +
      `(day, type_id, is_buy, ${ROLLUP_OUTCOME_COLUMNS}) ` +
      `SELECT :day, type_id, is_buy, ${ROLLUP_OUTCOME_SELECT} ` +
      `FROM ${MarketOrderClose.tableName} WHERE status = 'ambiguous' ` +
      'AND first_missed_at >= :lookback AND first_missed_at < :end ' +
      'AND resolved_at >= :start AND resolved_at < :end ' +
      "AND outcome IN ('filled', 'cancelled') GROUP BY type_id, is_buy " +
      `ON DUPLICATE KEY UPDATE ${ROLLUP_OUTCOME_REPLACE}`,
      {
        replacements: {
          day,
          start,
          end,
          lookback: new Date(start.getTime() - FIRST_MISS_LOOKBACK_HOURS * 3600_000),
        },
        type: QueryTypes.INSERT,
        transaction,
      },
    );
  }
}

/** Shared with the poll, which adds each resolved batch as it lands. */
export const ROLLUP_OUTCOME_COLUMNS =
  'filled_volume, filled_isk, filled_count, cancelled_volume, cancelled_count';

export const ROLLUP_OUTCOME_SELECT =
  "SUM(IF(outcome = 'filled', volume_remain, 0)), " +
  "SUM(IF(outcome = 'filled', volume_remain * price, 0)), " +
  "SUM(outcome = 'filled'), " +
  "SUM(IF(outcome = 'cancelled', volume_remain, 0)), " +
  "SUM(outcome = 'cancelled')";

const ROLLUP_OUTCOME_REPLACE =
  'filled_volume = VALUES(filled_volume), filled_isk = VALUES(filled_isk), ' +
  'filled_count = VALUES(filled_count), cancelled_volume = VALUES(cancelled_volume), ' +
  'cancelled_count = VALUES(cancelled_count)';

export const ROLLUP_OUTCOME_ADD =
  'filled_volume = filled_volume + VALUES(filled_volume), ' +
  'filled_isk = filled_isk + VALUES(filled_isk), ' +
  'filled_count = filled_count + VALUES(filled_count), ' +
  'cancelled_volume = cancelled_volume + VALUES(cancelled_volume), ' +
  'cancelled_count = cancelled_count + VALUES(cancelled_count)';

function dayBounds(day: string): { start: Date; end: Date } {
  return {
    start: new Date(`${day}T00:00:00Z`),
    end: new Date(`${addIsoDays(day, 1)}T00:00:00Z`),
  };
}

function decision(
  item: { close: CloseRow; score: number; reason: string },
  outcome: CloseOutcome,
  adjustment: CloseAdjustment | null,
): Decision {
  return {
    orderId: Number(item.close.order_id),
    score: item.score,
    reason: item.reason,
    outcome,
    adjustment,
  };
}

function tally<K extends string>(values: readonly K[], keys: readonly K[]): Record<K, number> {
  const counts = Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
  for (const value of values) {
    counts[value] += 1;
  }
  return counts;
}
