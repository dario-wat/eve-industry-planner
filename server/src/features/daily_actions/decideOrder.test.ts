import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeeRates } from '@internal/shared';
import {
  buyReturnPerDay,
  cancelDuplicates,
  DecisionInput,
  DEFAULT_RETURN_PER_DAY,
  decideOrder as decide,
  rankDecisions,
} from './decideOrder';

const PERIMETER: FeeRates = {
  brokerRate: 0.005,
  sccSurchargeRate: 0.005,
  salesTaxRate: 0.03375,
  relistDiscount: 0.8,
};
const JITA: FeeRates = { ...PERIMETER, brokerRate: 0.01, sccSurchargeRate: 0 };

const decideOrder = (input: DecisionInput) => decide(input, 0.005);

const other = (price: number, volumeRemain = 10, issued = '2026-12-10T00:00:00Z') =>
  ({ price, volumeRemain, issued });

/** Bought at 1M, resold at 1.2M, with 100 units a day on each side: 10 of them ours. */
function buy(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    isBuy: true,
    price: 1_000_000,
    volumeRemain: 10,
    volumeTotal: 10,
    issued: '2026-12-11T00:00:00Z',
    competing: [],
    own: [],
    isLead: true,
    rates: PERIMETER,
    sellRates: JITA,
    flow: 100,
    exitFlow: 100,
    bestSell: 1_200_000,
    recentSellPrice: null,
    unitCost: null,
    heldUnits: 0,
    stockAgeDays: null,
    low30: null,
    bestBuyDay: 1000,
    usualHigh: 1_200_000,
    priceChange7: 0,
    ...overrides,
  };
}

/** Cost 1M, listed at 1.2M. */
function sell(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return buy({
    isBuy: false,
    price: 1_200_000,
    rates: JITA,
    unitCost: 1_000_000,
    ...overrides,
  });
}

function assertDecision(input: DecisionInput, action: string, reason: string) {
  const decision = decideOrder(input);
  assert.equal(`${decision.action} ${decision.reason}`, `${action} ${reason}`);
  return decision;
}

test('an outbid buy that still pays at the top moves one step over the best price', () => {
  const decision = assertDecision(
    buy({ competing: [other(1_010_000, 200), other(1_005_000, 50)] }),
    'reprice',
    'outbid',
  );
  assert.equal(decision.target!.price, 1_011_000);
  assert.equal(decision.current!.unitsAhead, 250);
  assert.equal(decision.target!.unitsAhead, 0);
  assert.equal(decision.target!.daysToFill, 1);
  // Order value 10.11M up from 10M: the 100 ISK owner minimum, 20% of 0.5%, and 0.5% of the raise.
  assert.ok(Math.abs(decision.fee! - (100 + 10_110 + 550)) < 1e-6);
  assert.ok(decision.gain! > 0);
});

test('your own better orders are ahead in the queue but are not competition', () => {
  const decision = assertDecision(
    buy({ own: [other(1_050_000, 30)], isLead: false }),
    'hold',
    'on_top',
  );
  assert.equal(decision.current!.unitsAhead, 30);
  assert.equal(decision.bestPrice, null);
});

test('at the same price only older orders are ahead', () => {
  const older = buy({ competing: [other(1_000_000, 5, '2026-12-10T00:00:00Z')] });
  const newer = buy({ competing: [other(1_000_000, 5, '2026-12-12T00:00:00Z')] });
  assert.equal(decideOrder(older).current!.unitsAhead, 5);
  assert.equal(decideOrder(newer).current!.unitsAhead, 0);
});

test('a buy that would lose money is cancelled, even on top', () => {
  assertDecision(buy({ bestSell: 1_030_000 }), 'cancel', 'loses_money');
});

test('a deep buy is held if the item traded that low in the last 30 days, else cancelled', () => {
  const deep = { competing: [other(1_100_000, 500)], isLead: false };
  assertDecision(buy({ ...deep, low30: 990_000 }), 'hold', 'dip_catcher');
  assertDecision(buy({ ...deep, low30: 1_020_000 }), 'cancel', 'out_of_reach');
});

test('a lone deep buy the item traded at stays a dip-catcher instead of chasing the top', () => {
  const competing = [other(1_100_000, 500)];
  assertDecision(buy({ competing, low30: 990_000 }), 'hold', 'dip_catcher');
  assertDecision(buy({ competing, low30: 1_020_000, volumeRemain: 20 }), 'reprice', 'outbid');
});

test('a deep buy behind more units than sell in the best day does not catch dips', () => {
  assertDecision(
    buy({
      competing: [other(1_100_000, 500)],
      isLead: false,
      low30: 990_000,
      bestBuyDay: 400,
    }),
    'cancel',
    'queue_too_long',
  );
});

test('a deep lead follows the top when other orders are left to catch the dips', () => {
  const input = { competing: [other(1_100_000, 500)], low30: 940_000, volumeRemain: 20 };
  assertDecision(buy(input), 'hold', 'dip_catcher');
  assertDecision(buy({ ...input, own: [other(950_000)] }), 'reprice', 'outbid');
});

test('of two waiting buys at about the same price only the larger is kept', () => {
  const deep = { competing: [other(1_100_000, 500)], isLead: false, low30: 900_000 };
  const decided = (price: number, volumeRemain: number) => {
    const input = buy({ ...deep, price, volumeRemain });
    return { ...decideOrder(input), isBuy: true, price, volumeRemain };
  };
  const reasons = (ladder: ReturnType<typeof decided>[]) =>
    cancelDuplicates(ladder, 0.005).map(({ reason }) => reason);
  assert.deepEqual(
    reasons([decided(1_000_000, 10), decided(995_000, 15), decided(950_000, 5)]),
    ['smaller_duplicate', 'dip_catcher', 'dip_catcher'],
  );
  const moving = { ...decided(995_000, 15), reason: 'outbid' as const };
  assert.deepEqual(reasons([decided(1_000_000, 10), moving]), ['dip_catcher', 'outbid']);
});

test('a rung just behind the best price is held', () => {
  assertDecision(
    buy({ competing: [other(1_005_000, 500)], isLead: false, low30: 1_002_000 }),
    'hold',
    'near_top',
  );
});

test('a buy with no margin left at the top is cancelled unless it fills in time anyway', () => {
  const thin = { bestSell: 1_060_000, competing: [other(1_012_000, 500)] };
  assertDecision(buy(thin), 'cancel', 'margin_gone');
  assertDecision(buy({ ...thin, competing: [other(1_012_000, 20)] }), 'hold', 'fills_in_time');
});

test('a buy far above the next competitor moves down behind the gap', () => {
  const decision = assertDecision(
    buy({ competing: [other(900_000)], volumeRemain: 20 }),
    'reprice',
    'gap_behind',
  );
  assert.equal(decision.target!.price, 900_100);
});

test('a sell is not raised above the usual daily high', () => {
  const decision = assertDecision(
    sell({ competing: [other(5_000_000)], usualHigh: 1_300_000, volumeRemain: 20 }),
    'reprice',
    'gap_behind',
  );
  assert.equal(decision.target!.price, 1_299_000);
});

test('an outbid sell follows the top down only while it clears its cost', () => {
  const decision = assertDecision(
    sell({ competing: [other(1_150_000, 500)] }),
    'reprice',
    'outbid',
  );
  assert.equal(decision.target!.price, 1_149_000);
  assertDecision(sell({ competing: [other(1_020_000, 500)] }), 'hold', 'below_cost');
});

test('a sell with unknown cost is repriced only when that makes it fill in time', () => {
  const decision = assertDecision(
    sell({ unitCost: null, competing: [other(1_150_000, 500)] }),
    'reprice',
    'outbid',
  );
  assert.equal(decision.target!.profit, null);
  assert.equal(decision.gain, null);
  assertDecision(
    sell({ unitCost: null, competing: [other(1_150_000, 20)] }),
    'hold',
    'fills_in_time',
  );
});

test('missing fees or resale price never lead to an action', () => {
  assertDecision(buy({ rates: null }), 'hold', 'missing_data');
  assertDecision(buy({ bestSell: null }), 'hold', 'missing_data');
});

test('flags an order that will not fill in time, too much stock, and old stock', () => {
  assert.deepEqual(
    decideOrder(buy({ flow: 10, exitFlow: 2 })).flags,
    ['unlikely_to_fill', 'over_committed'],
  );
  assert.deepEqual(decideOrder(sell({ stockAgeDays: 45 })).flags, ['aging_stock']);
});

test('a cancel gains what its capital earns elsewhere, plus a loss avoided', () => {
  const close = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1, `${actual} is not ${expected}`);
  // Waits longer than 30 days count as 30: 10M at 0.5% a day.
  const outOfReach = decideOrder(buy({
    competing: [other(1_100_000, 5000)],
    isLead: false,
    low30: 1_020_000,
  }));
  assert.equal(outOfReach.reason, 'out_of_reach');
  close(outOfReach.gain!, 1_500_000);

  // One day to fill and one to resell.
  const losing = decideOrder(buy({ bestSell: 1_030_000 }));
  close(losing.gain!, 100_000 - losing.current!.profit!);
});

test('a reprice that gains under 1M in all is left alone', () => {
  const behind = { competing: [other(1_010_000, 20)] };
  assertDecision(buy({ ...behind, volumeRemain: 1 }), 'hold', 'fills_in_time');
});

test('a sell that soon fills at a better price is not rushed to the top', () => {
  const input = sell({ volumeRemain: 20, competing: [other(1_130_000, 30)] });
  const decision = assertDecision(input, 'hold', 'fills_in_time');
  assert.equal(decision.current!.daysToFill, 5);
  // The same order is worth moving when the wait is long.
  assertDecision({ ...input, competing: [other(1_130_000, 400)] }, 'reprice', 'outbid');
});

test('actions rank by gain, unknown gains after them, holds last', () => {
  const base = decideOrder(buy());
  const ranked = rankDecisions([
    { ...base, reason: 'on_top' as const },
    { ...base, action: 'reprice' as const, gain: null },
    { ...base, action: 'reprice' as const, gain: 2 },
    { ...base, action: 'cancel' as const, gain: 3 },
  ]);
  assert.deepEqual(ranked.map(({ action, gain }) => [action, gain]), [
    ['cancel', 3],
    ['reprice', 2],
    ['reprice', null],
    ['hold', null],
  ]);
});

test('the return per day comes from the buys that stay, with a default without any', () => {
  const kept = { ...decideOrder(buy()), isBuy: true };
  assert.ok(Math.abs(buyReturnPerDay([kept]) - kept.current!.profit! / 2 / 10_000_000) < 1e-9);
  assert.equal(buyReturnPerDay([{ ...kept, action: 'cancel' }]), DEFAULT_RETURN_PER_DAY);
});

test('a small leftover buy is flagged as nearly filled', () => {
  assert.deepEqual(decideOrder(buy({ volumeRemain: 2 })).flags, ['nearly_filled']);
  assert.deepEqual(decideOrder(buy({ volumeRemain: 5 })).flags, []);
});

test('recent sell prices count before the 30-day high, and flag a spike', () => {
  const risen = { price: 880_000, bestSell: 1_000_000, usualHigh: 500_000 };
  assertDecision(buy(risen), 'cancel', 'loses_money');
  const decision = assertDecision(buy({ ...risen, recentSellPrice: 1_075_000 }), 'hold', 'on_top');
  assert.ok(decision.current!.margin! > 0.07);
  assert.deepEqual(decision.flags, ['price_spiked']);
});

test('a lone high sell order does not raise what a buy is expected to sell for', () => {
  assertDecision(buy({ bestSell: 5_000_000, recentSellPrice: 1_000_000 }), 'cancel', 'loses_money');
});

test('when the top does not pay, a buy moves to the price below it that earns most a day', () => {
  // Resells for 1.06M, 1.014M after fees.
  const behind = {
    price: 990_000,
    bestSell: 1_060_000,
    competing: [other(1_060_000, 10), other(1_000_000, 500), other(995_000, 500)],
  };
  const decision = assertDecision(buy(behind), 'reprice', 'better_below_top');
  assert.equal(decision.target!.price, 1_001_000);
  assert.equal(decision.target!.unitsAhead, 10);
  assert.ok(decision.target!.margin! >= 0.01);
});

test('a buy stops below the top when the few units ahead cost less than outbidding them', () => {
  const behind = { volumeRemain: 40, competing: [other(1_100_000, 5), other(1_010_000, 500)] };
  const decision = assertDecision(buy(behind), 'reprice', 'better_below_top');
  assert.equal(decision.target!.price, 1_011_000);
  assert.equal(decision.target!.unitsAhead, 5);
  assertDecision(
    buy({ ...behind, competing: [other(1_100_000, 400), other(1_010_000, 500)] }),
    'reprice',
    'outbid',
  );
});

test('a sell stops just under a wall when the few cheaper units sell before it', () => {
  const behind = { volumeRemain: 30, competing: [other(1_100_000, 10), other(1_190_000, 400)] };
  const decision = assertDecision(sell(behind), 'reprice', 'better_below_top');
  assert.equal(decision.target!.price, 1_189_000);
  assert.equal(decision.target!.unitsAhead, 10);
  assertDecision(
    sell({ ...behind, competing: [other(1_100_000, 400), other(1_190_000, 400)] }),
    'reprice',
    'outbid',
  );
});

test('a buy that fills in time is not moved a little when the top gains too little', () => {
  assertDecision(
    buy({ volumeRemain: 40, competing: [other(1_100_000, 5), other(1_001_000, 20)] }),
    'hold',
    'fills_in_time',
  );
});

test('a price below the top is not suggested when it still fills too late', () => {
  assertDecision(
    buy({
      bestSell: 1_060_000,
      competing: [other(1_060_000, 200), other(1_004_000, 500)],
      low30: 990_000,
      price: 1_001_000,
    }),
    'cancel',
    'margin_gone',
  );
});

test('a deep buy with under 10% margin does not catch dips', () => {
  const deep = { competing: [other(1_100_000, 500)], isLead: false, low30: 990_000 };
  assertDecision(buy({ ...deep, bestSell: 1_170_000 }), 'hold', 'dip_catcher');
  assertDecision(buy({ ...deep, bestSell: 1_160_000 }), 'cancel', 'thin_dip');
});

test('a buy is lowered to a dip-catcher price instead of cancelled', () => {
  const thin = {
    volumeRemain: 40,
    competing: [other(1_100_000, 500)],
    isLead: false,
    bestSell: 1_160_000,
  };
  const decision = assertDecision(buy({ ...thin, low30: 980_000 }), 'reprice', 'lower_to_dip');
  assert.ok(decision.target!.price < 1_000_000 && decision.target!.price > 990_000);
  assert.ok(decision.target!.margin! >= 0.1 && decision.target!.margin! < 0.102);
  assert.ok(decision.gain! > 0);
  // It never traded that low, or the queue is too long.
  assertDecision(buy({ ...thin, low30: 999_000 }), 'cancel', 'thin_dip');
  assertDecision(buy({ ...thin, low30: 980_000, bestBuyDay: 400 }), 'cancel', 'queue_too_long');
});

test('a buy is not lowered onto another waiting buy', () => {
  const thin = {
    competing: [other(1_100_000, 500)],
    isLead: false,
    bestSell: 1_160_000,
    low30: 900_000,
  };
  const decided = (price: number, volumeRemain: number) => ({
    ...decideOrder(buy({ ...thin, price, volumeRemain })), isBuy: true, price, volumeRemain,
  });
  const result = cancelDuplicates([decided(1_000_000, 40), decided(985_000, 20)], 0.005);
  assert.deepEqual(result.map(({ reason }) => reason), ['smaller_duplicate', 'dip_catcher']);
  assert.equal(result[0].target, null);
  const both = cancelDuplicates([decided(1_000_000, 20), decided(1_010_000, 40)], 0.005);
  assert.deepEqual(both.map(({ reason }) => reason), ['smaller_duplicate', 'lower_to_dip']);
});

test('after a jump in price a buy is expected to resell for less', () => {
  const marginAfter = (priceChange7: number | null, overrides: Partial<DecisionInput> = {}) =>
    decideOrder(buy({ recentSellPrice: 1_200_000, priceChange7, ...overrides })).current!.margin!;
  const marginAt = (bestSell: number) => decideOrder(buy({ bestSell })).current!.margin!;
  assert.equal(marginAfter(0.04), marginAt(1_200_000));
  assert.ok(Math.abs(marginAfter(0.05) - marginAt(1_170_000)) < 1e-9);
  assert.ok(Math.abs(marginAfter(0.1) - marginAt(1_116_000)) < 1e-9);
  assert.equal(marginAfter(-0.2), marginAt(1_200_000));
  // Sell orders that already came down further count as they are.
  assert.equal(marginAfter(0.1, { bestSell: 1_100_000 }), marginAt(1_100_000));
  // With few recent trades the resale price is the 30-day high, which the jump did not raise.
  assert.equal(marginAfter(0.1, { recentSellPrice: null }), marginAt(1_200_000));
});

test('a sell priced well above recent sales is expected to fill more slowly', () => {
  const daysAt = (recentSellPrice: number | null) =>
    decideOrder(sell({ volumeRemain: 100, recentSellPrice })).current!.daysToFill!;
  const close = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
  close(daysAt(null), 10);
  close(daysAt(1_200_000 / 1.02), 10);
  close(daysAt(1_200_000 / 1.08), 10 / 0.75);
  close(daysAt(1_200_000 / 1.055), 10 / 0.875);
  close(daysAt(1_200_000 / 3), 10 / 0.05);
});
