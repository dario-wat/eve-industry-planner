import { CompetitionSideRes, TopCause, TopTenureRes } from '@internal/shared';
import { DAY_MS, HOUR_MS } from '../../lib/time';

/** Markets are shut for about half an hour of every day. */
const UP_SHARE = 23.5 / 24;
/** Hourly samples a drift needs before it means anything. */
const MIN_DRIFT_SAMPLES = 6;

export type TopRecord = {
  /** Epoch milliseconds. */
  observedAt: number;
  orderId: number | null;
  price: number | null;
  cause: TopCause;
  /** The order was listed since the poll before; null when not recorded. */
  newOrder: boolean | null;
};

/**
 * Stats for one side over [windowStart, now]. `records` are oldest first and may start with the
 * last record before the window, which says what was on top when the window opened.
 */
export function sideCompetition(
  records: readonly TopRecord[],
  isBuy: boolean,
  windowStart: number,
  now: number,
): CompetitionSideRes | null {
  if (records.length === 0) {
    return null;
  }
  const coveredFrom = Math.max(windowStart, records[0].observedAt);
  const coveredHours = Math.max(0, (now - coveredFrom) / HOUR_MS) * UP_SHARE;

  let undercuts = 0;
  let newListings = 0;
  let knownOrigin = 0;
  const steps: number[] = [];
  const repricers = new Set<number>();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.observedAt < windowStart || record.cause !== 'beaten') {
      continue;
    }
    undercuts += 1;
    if (record.newOrder !== null) {
      knownOrigin += 1;
      if (record.newOrder) {
        newListings += 1;
      } else if (record.orderId !== null) {
        repricers.add(record.orderId);
      }
    }
    const beatPrice = i > 0 ? records[i - 1].price : null;
    if (beatPrice !== null && beatPrice > 0 && record.price !== null) {
      steps.push(Math.abs(record.price - beatPrice) / beatPrice);
    }
  }

  return {
    coveredHours,
    undercuts,
    hoursPerUndercut: undercuts > 0 ? coveredHours / undercuts : null,
    repricers: repricers.size,
    newListingShare: knownOrigin > 0 ? newListings / knownOrigin : null,
    medianUndercut: median(steps),
    driftPerDay: driftPerDay(records, isBuy, coveredFrom, now),
  };
}

/** Median 24-hour move of the top toward the other side, sampled every hour. */
export function driftPerDay(
  records: readonly TopRecord[],
  isBuy: boolean,
  from: number,
  now: number,
): number | null {
  const moves: number[] = [];
  const startPrice = priceCursor(records);
  const endPrice = priceCursor(records);
  for (let t = Math.ceil(from / HOUR_MS) * HOUR_MS; t + DAY_MS <= now; t += HOUR_MS) {
    const start = startPrice(t);
    const end = endPrice(t + DAY_MS);
    if (start === null || end === null || start <= 0) {
      continue;
    }
    moves.push((isBuy ? end - start : start - end) / start);
  }
  return moves.length >= MIN_DRIFT_SAMPLES ? median(moves) : null;
}

/** Price on top at a time, for times asked in increasing order. */
function priceCursor(records: readonly TopRecord[]): (time: number) => number | null {
  let index = -1;
  return (time) => {
    while (index + 1 < records.length && records[index + 1].observedAt <= time) {
      index += 1;
    }
    return index < 0 ? null : records[index].price;
  };
}

/** Spells on top that start at or after `from` and have ended. */
export function topTenures(records: readonly TopRecord[], from: number): TopTenureRes[] {
  const tenures: TopTenureRes[] = [];
  let start: TopRecord | null = null;
  for (const record of records) {
    if (start !== null && record.orderId !== start.orderId) {
      if (start.observedAt >= from) {
        tenures.push({
          minutes: (record.observedAt - start.observedAt) / 60_000,
          beaten: record.cause === 'beaten',
        });
      }
      start = null;
    }
    if (start === null && record.orderId !== null) {
      start = record;
    }
  }
  return tenures;
}

/** Undercuts at or after `from` per UTC weekday (0 = Monday) and hour. */
export function undercutHeatmap(records: readonly TopRecord[], from: number): number[][] {
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const record of records) {
    if (record.cause !== 'beaten' || record.observedAt < from) {
      continue;
    }
    const time = new Date(record.observedAt);
    cells[(time.getUTCDay() + 6) % 7][time.getUTCHours()] += 1;
  }
  return cells;
}

function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
