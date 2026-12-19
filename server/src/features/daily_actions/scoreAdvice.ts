import {
  AdviceTakenRes,
  OrderAction,
  OrderActionReason,
  ScorecardRowRes,
} from '@internal/shared';
import { DAY_MS } from '../../lib/time';
import { isSamePrice } from './openOrders';

/** How long after the advice an action still counts as taking it. */
const TAKE_WINDOW_MS = DAY_MS;
export const FILL_HORIZON_DAYS = [1, 3, 7] as const;
/** Days within which others trading at a cancelled order's price means it could have filled. */
const REACH_DAYS = 7;

export type AdviceInput = {
  decidedAt: number;
  action: OrderAction;
  reason: OrderActionReason;
  isBuy: boolean;
  price: number;
  volumeRemain: number;
  daysToFill: number | null;
  newPrice: number | null;
  newDaysToFill: number | null;
};

export type OrderEnd = { at: number; outcome: 'filled' | 'cancelled' | 'expired' | 'unknown' };

type Repriced = { at: number; kind: 'repriced'; price: number };
type Traded = { at: number; kind: 'traded'; units: number };

/** What the stored book saw of one order. Null for an order it does not cover. */
export type OrderHistory = {
  /** Oldest first. */
  changes: readonly (Repriced | Traded)[];
  /** When it left the book, null while it is open. */
  end: OrderEnd | null;
};

/** Others' fills of the item on the order's side. */
export type MarketTrade = { at: number; price: number };

export type AdviceScore = {
  taken: AdviceTakenRes;
  takenPrice: number | null;
  followed: boolean | null;
  predictedDays: number | null;
  filled: (number | null)[];
  daysToFull: number | null;
  onTime: boolean | null;
  priceReached: boolean | null;
};

/** `dataUntil` is when the book was last seen, so later outcomes are unknown, not missing. */
export function scoreAdvice(
  advice: AdviceInput,
  history: OrderHistory | null,
  trades: readonly MarketTrade[],
  dataUntil: number,
): AdviceScore {
  const priceReached = advice.action === 'cancel' ? reached(advice, trades, dataUntil) : null;
  if (history === null) {
    return {
      taken: 'untracked',
      takenPrice: null,
      followed: null,
      predictedDays: null,
      filled: FILL_HORIZON_DAYS.map(() => null),
      daysToFull: null,
      onTime: null,
      priceReached,
    };
  }
  const { decidedAt } = advice;
  const later = history.changes.filter((change) => change.at > decidedAt);
  const end = history.end !== null && history.end.at > decidedAt ? history.end : null;
  const reprice = later.find((change): change is Repriced => change.kind === 'repriced');
  const takenBy = decidedAt + TAKE_WINDOW_MS;
  let taken: AdviceTakenRes;
  if (reprice !== undefined && reprice.at <= takenBy && (end === null || reprice.at < end.at)) {
    taken = 'repriced';
  } else if (end !== null && end.at <= takenBy) {
    taken = END_TAKEN[end.outcome];
  } else {
    taken = dataUntil >= takenBy ? 'unchanged' : 'pending';
  }

  const repriced = taken === 'repriced' ? reprice ?? null : null;
  const start = repriced?.at ?? decidedAt;
  const unitsAtStart = advice.volumeRemain - later
    .filter((change) => change.at <= start)
    .reduce((total, change) => total + (change.kind === 'traded' ? change.units : 0), 0);
  const fills = fillsAfter(history, start, unitsAtStart);
  const predictedDays = repriced === null
    ? advice.daysToFill
    : advice.action === 'reprice' && advice.newPrice !== null
      && isSamePrice(repriced.price, advice.newPrice)
      ? advice.newDaysToFill
      : null;
  // Nothing counts before its time has passed, or quick fills would make every rate look good.
  const filledBy = (at: number): number | null => {
    if (at > dataUntil) {
      return null;
    }
    if (fills.fullAt !== null && fills.fullAt <= at) {
      return 1;
    }
    return fills.stoppedAt !== null && fills.stoppedAt <= at
      ? null
      : fills.unitsBy(at) / Math.max(1, unitsAtStart);
  };
  const filled = FILL_HORIZON_DAYS.map((days) => filledBy(start + days * DAY_MS));
  const onTimeShare = predictedDays === null ? null : filledBy(start + predictedDays * DAY_MS);
  const onTime = onTimeShare === null ? null : onTimeShare >= 1;
  return {
    taken,
    takenPrice: repriced?.price ?? null,
    followed: followedAdvice(advice.action, taken),
    predictedDays,
    filled,
    daysToFull: fills.fullAt === null ? null : (fills.fullAt - start) / DAY_MS,
    onTime,
    priceReached,
  };
}

const END_TAKEN: Record<OrderEnd['outcome'], AdviceTakenRes> = {
  filled: 'filled',
  cancelled: 'cancelled',
  expired: 'expired',
  unknown: 'vanished',
};

function followedAdvice(action: OrderAction, taken: AdviceTakenRes): boolean | null {
  if (taken === 'pending' || taken === 'vanished' || taken === 'untracked') {
    return null;
  }
  if (taken === 'filled') {
    return action === 'hold' ? true : null;
  }
  switch (action) {
    case 'reprice':
      return taken === 'repriced';
    case 'cancel':
      return taken === 'cancelled';
    case 'hold':
      return taken === 'unchanged' || taken === 'expired';
  }
}

/** Units filled from `start` at the order's price then, until it was moved or left the book. */
function fillsAfter(history: OrderHistory, start: number, units: number) {
  const fills: { at: number; units: number }[] = [];
  let stoppedAt: number | null = null;
  for (const change of history.changes) {
    if (change.at <= start) {
      continue;
    }
    if (change.kind === 'repriced') {
      stoppedAt = change.at;
      break;
    }
    fills.push({ at: change.at, units: change.units });
  }
  const { end } = history;
  if (end !== null && end.at > start && (stoppedAt === null || end.at < stoppedAt)) {
    if (end.outcome === 'filled') {
      const before = fills.reduce((total, fill) => total + fill.units, 0);
      fills.push({ at: end.at, units: Math.max(0, units - before) });
    } else {
      stoppedAt = end.at;
    }
  }
  const unitsBy = (at: number) => fills
    .filter((fill) => fill.at <= at)
    .reduce((total, fill) => total + fill.units, 0);
  let fullAt: number | null = null;
  let total = 0;
  for (const fill of fills) {
    total += fill.units;
    if (total >= units) {
      fullAt = fill.at;
      break;
    }
  }
  return { unitsBy, fullAt, stoppedAt };
}

function reached(
  advice: AdviceInput,
  trades: readonly MarketTrade[],
  dataUntil: number,
): boolean | null {
  const until = advice.decidedAt + REACH_DAYS * DAY_MS;
  const hit = trades.some((trade) => trade.at > advice.decidedAt && trade.at <= until
    && (advice.isBuy ? trade.price <= advice.price : trade.price >= advice.price));
  return hit ? true : dataUntil >= until ? false : null;
}

export type ScoredAdvice = AdviceScore & {
  action: OrderAction;
  reason: OrderActionReason;
};

/** One row per action and reason, in the order they first appear. */
export function summarizeScores(scores: readonly ScoredAdvice[]): ScorecardRowRes[] {
  const groups = new Map<string, ScoredAdvice[]>();
  for (const score of scores) {
    const key = `${score.action}:${score.reason}`;
    groups.set(key, [...(groups.get(key) ?? []), score]);
  }
  return [...groups.values()].map((group) => {
    const count = (pick: (score: ScoredAdvice) => boolean | null) => {
      const known = group.filter((score) => pick(score) !== null);
      return { yes: known.filter((score) => pick(score)).length, known: known.length };
    };
    const followed = count((score) => score.followed);
    const onTime = count((score) => score.onTime);
    const priceReached = count((score) => score.priceReached);
    const filled7 = (wasFollowed: boolean) => mean(group
      .filter((score) => score.followed === wasFollowed)
      .map((score) => score.filled[FILL_HORIZON_DAYS.indexOf(7)])
      .filter((share): share is number => share !== null));
    return {
      action: group[0].action,
      reason: group[0].reason,
      advice: group.length,
      followed: followed.yes,
      followedKnown: followed.known,
      filled7Followed: filled7(true),
      filled7Ignored: filled7(false),
      onTime: onTime.yes,
      onTimeKnown: onTime.known,
      priceReached: priceReached.yes,
      priceReachedKnown: priceReached.known,
      medianPredictedDays: median(group
        .map((score) => score.predictedDays)
        .filter((days): days is number => days !== null)),
    };
  });
}

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
