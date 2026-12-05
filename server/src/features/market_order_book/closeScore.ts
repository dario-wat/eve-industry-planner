export const CLOSE_RULE_VERSION = 2;

/** Outcome cut-offs for a score on its own. */
export const FILLED_SCORE = 0.9;
export const CANCELLED_SCORE = 0.1;
/** Lowest score the nightly reconcile may still count as filled when history has room. */
export const BUDGET_FILL_SCORE = 0.6;

export type CloseOutcome = 'filled' | 'cancelled' | 'unknown';

/** The close columns the score reads. BIGINT columns may come back as strings. */
export type ScorableClose = {
  is_buy: boolean | number;
  price: number;
  volume_remain: number | string;
  volume_total: number | string;
  better_orders_before: number;
  poll_missed_count: number;
  poll_traded_volume: number | string;
  survivor_order_id: number | string | null;
  relist_order_id: number | string | null;
};

/** 30-day medians from derived_market_history_summary. */
export type TypeVolume = { medianUnits: number; medianPrice: number | null };

export type CloseScore = { score: number; reason: string };

/**
 * How likely a vanished order was filled rather than cancelled, from 0 to 1, and
 * the factors that produced it. A better order that survived both polls means
 * the market never reached this one, so it was cancelled.
 */
export function scoreClose(close: ScorableClose, volume: TypeVolume | undefined): CloseScore {
  if (close.survivor_order_id !== null) {
    return { score: 0, reason: 'survivor' };
  }
  const remain = Number(close.volume_remain);
  const factors: string[] = [];
  let score = 0.5;
  const add = (factor: string, weight: number): void => {
    factors.push(factor);
    score += weight;
  };

  if (close.better_orders_before === 0) {
    add('best', 0.25);
  } else if (close.poll_missed_count > close.better_orders_before) {
    add('sweep', 0.2);
  } else {
    factors.push('behind');
  }
  if (Number(close.poll_traded_volume) > 0) {
    add('traded', 0.1);
  }
  if (remain < Number(close.volume_total)) {
    add('partial', 0.1);
  }
  if (volume === undefined || volume.medianUnits <= 0) {
    factors.push('no_history');
  } else {
    const share = remain / volume.medianUnits;
    if (share > 1) {
      add('over_day', -0.4);
    } else if (share > 0.2) {
      add('large', -0.1);
    } else if (share < 0.04) {
      add('small', 0.1);
    }
  }
  if (close.relist_order_id !== null && remain > 1) {
    add('relist', -0.3);
  }
  const medianPrice = volume?.medianPrice ?? null;
  if (!close.is_buy && medianPrice !== null && medianPrice > 0 && close.price > 3 * medianPrice) {
    add('extreme_price', -0.4);
  }
  return {
    score: Math.round(Math.min(1, Math.max(0, score)) * 100) / 100,
    reason: factors.join('+'),
  };
}

export function outcomeFromScore(score: number): CloseOutcome {
  if (score >= FILLED_SCORE) {
    return 'filled';
  }
  if (score <= CANCELLED_SCORE) {
    return 'cancelled';
  }
  return 'unknown';
}
