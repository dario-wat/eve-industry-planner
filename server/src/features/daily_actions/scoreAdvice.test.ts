import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY_MS } from '../../lib/time';
import { AdviceInput, OrderHistory, scoreAdvice, summarizeScores } from './scoreAdvice';

const T0 = Date.parse('2026-12-10T00:00:00Z');
const hours = (count: number) => T0 + count * 3_600_000;
const days = (count: number) => T0 + count * DAY_MS;
const UNTIL = days(20);

function advice(overrides: Partial<AdviceInput> = {}): AdviceInput {
  return {
    decidedAt: T0,
    action: 'hold',
    reason: 'fills_in_time',
    isBuy: false,
    price: 100,
    volumeRemain: 10,
    daysToFill: 2,
    newPrice: null,
    newDaysToFill: null,
    ...overrides,
  };
}

const history = (overrides: Partial<OrderHistory> = {}): OrderHistory =>
  ({ changes: [], end: null, ...overrides });

test('a reprice taken within a day is judged at the new price from when it was made', () => {
  const score = scoreAdvice(
    advice({ action: 'reprice', reason: 'outbid', newPrice: 99, newDaysToFill: 1, daysToFill: 9 }),
    history({
      changes: [
        { at: hours(2), kind: 'traded', units: 2 },
        { at: hours(5), kind: 'repriced', price: 99 },
        { at: hours(20), kind: 'traded', units: 8 },
      ],
    }),
    [],
    UNTIL,
  );
  assert.equal(score.taken, 'repriced');
  assert.equal(score.takenPrice, 99);
  assert.equal(score.followed, true);
  assert.equal(score.predictedDays, 1);
  assert.deepEqual(score.filled, [1, 1, 1]);
  assert.equal(score.daysToFull, 15 / 24);
  assert.equal(score.onTime, true);
});

test('ignored advice is judged at the old price, and a later move stops the count', () => {
  const score = scoreAdvice(
    advice({ action: 'reprice', reason: 'outbid', newPrice: 99, newDaysToFill: 1, daysToFill: 9 }),
    history({
      changes: [
        { at: hours(30), kind: 'traded', units: 5 },
        { at: days(2), kind: 'repriced', price: 98 },
      ],
    }),
    [],
    UNTIL,
  );
  assert.equal(score.taken, 'unchanged');
  assert.equal(score.followed, false);
  assert.equal(score.predictedDays, 9);
  assert.deepEqual(score.filled, [0, null, null]);
  assert.equal(score.onTime, null);
});

test('a hold that filled counts as followed and on time', () => {
  const score = scoreAdvice(
    advice(),
    history({
      changes: [{ at: hours(6), kind: 'traded', units: 4 }],
      end: { at: hours(40), outcome: 'filled' },
    }),
    [],
    UNTIL,
  );
  assert.equal(score.taken, 'unchanged');
  assert.equal(score.followed, true);
  assert.deepEqual(score.filled, [0.4, 1, 1]);
  assert.equal(score.onTime, true);
});

test('a hold that missed its predicted days is late', () => {
  const score = scoreAdvice(advice({ daysToFill: 1 }), history(), [], UNTIL);
  assert.equal(score.onTime, false);
  assert.deepEqual(score.filled, [0, 0, 0]);
});

test('a taken cancel says whether others traded at its price within a week', () => {
  const cancel = advice({ action: 'cancel', reason: 'out_of_reach', isBuy: true, price: 90 });
  const cancelled = history({ end: { at: hours(3), outcome: 'cancelled' } });
  const score = scoreAdvice(cancel, cancelled, [{ at: days(3), price: 89 }], UNTIL);
  assert.equal(score.taken, 'cancelled');
  assert.equal(score.followed, true);
  assert.equal(score.priceReached, true);
  assert.deepEqual(score.filled, [null, null, null]);
  const reachedWith = (at: number, price: number) =>
    scoreAdvice(cancel, cancelled, [{ at, price }], UNTIL).priceReached;
  assert.equal(reachedWith(days(3), 91), false);
  assert.equal(reachedWith(days(9), 80), false);
  assert.equal(scoreAdvice(cancel, cancelled, [], days(2)).priceReached, null);
});

test('outcomes are unknown until the book has been seen long enough', () => {
  const score = scoreAdvice(advice(), history(), [], hours(10));
  assert.equal(score.taken, 'pending');
  assert.equal(score.followed, null);
  assert.deepEqual(score.filled, [null, null, null]);
  assert.equal(score.onTime, null);
  // A quick fill does not count before its horizon has passed, as a slow one could not.
  const quick = scoreAdvice(
    advice(),
    history({ end: { at: hours(2), outcome: 'filled' } }),
    [],
    hours(30),
  );
  assert.deepEqual(quick.filled, [1, null, null]);
  assert.equal(quick.onTime, null);
  assert.equal(quick.daysToFull, 2 / 24);
});

test('an order outside the stored book is untracked, and one that vanished is unclear', () => {
  assert.equal(scoreAdvice(advice(), null, [], UNTIL).taken, 'untracked');
  const vanished = scoreAdvice(
    advice(),
    history({ end: { at: hours(12), outcome: 'unknown' } }),
    [],
    UNTIL,
  );
  assert.equal(vanished.taken, 'vanished');
  assert.equal(vanished.followed, null);
  assert.deepEqual(vanished.filled, [null, null, null]);
});

test('a reprice that filled before it was taken says nothing about the advice', () => {
  const score = scoreAdvice(
    advice({ action: 'reprice', reason: 'outbid' }),
    history({ end: { at: hours(2), outcome: 'filled' } }),
    [],
    UNTIL,
  );
  assert.equal(score.taken, 'filled');
  assert.equal(score.followed, null);
});

test('the summary counts per action and reason', () => {
  const scored = [
    { action: 'hold' as const, reason: 'fills_in_time' as const, history: history() },
    {
      action: 'hold' as const,
      reason: 'fills_in_time' as const,
      history: history({ end: { at: hours(5), outcome: 'filled' } }),
    },
    {
      action: 'cancel' as const,
      reason: 'out_of_reach' as const,
      history: history({ end: { at: hours(1), outcome: 'cancelled' } }),
    },
  ].map(({ action, reason, history: orderHistory }) => ({
    action,
    reason,
    ...scoreAdvice(advice({ action, reason }), orderHistory, [], UNTIL),
  }));
  const [hold, cancel] = summarizeScores(scored);
  assert.equal(hold.advice, 2);
  assert.equal(hold.followed, 2);
  assert.equal(hold.filled7Followed, 0.5);
  assert.equal(hold.onTime, 1);
  assert.equal(hold.onTimeKnown, 2);
  assert.equal(hold.medianPredictedDays, 2);
  assert.equal(cancel.followed, 1);
  assert.equal(cancel.priceReachedKnown, 1);
});
