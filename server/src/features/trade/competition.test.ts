import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TopCause } from '@internal/shared';
import {
  TopRecord,
  driftPerDay,
  sideCompetition,
  topTenures,
  undercutHeatmap,
} from './competition';

const HOUR = 3_600_000;
// A Monday.
const T0 = Date.parse('2026-11-23T00:00:00Z');

function rec(
  hours: number,
  orderId: number | null,
  price: number | null,
  cause: TopCause,
  newOrder: boolean | null = null,
): TopRecord {
  return { observedAt: T0 + hours * HOUR, orderId, price, cause, newOrder };
}

test('no records, no stats', () => {
  assert.equal(sideCompetition([], false, T0, T0 + 48 * HOUR), null);
});

test('undercuts, repricers and step inside the window only', () => {
  const records = [
    rec(-5, 1, 100, 'start'),
    rec(-1, 2, 99, 'beaten', false),
    rec(2, 3, 98, 'beaten', true),
    rec(4, 2, 97, 'beaten', false),
    rec(6, 2, 96, 'repriced'),
    rec(8, 4, 97, 'left'),
    rec(10, 3, 95.03, 'beaten', false),
  ];
  const stats = sideCompetition(records, false, T0, T0 + 24 * HOUR)!;
  assert.equal(stats.undercuts, 3);
  assert.equal(stats.repricers, 2);
  assert.ok(Math.abs(stats.newListingShare! - 1 / 3) < 1e-9);
  assert.ok(Math.abs(stats.coveredHours - 23.5) < 1e-9);
  assert.ok(Math.abs(stats.hoursPerUndercut! - 23.5 / 3) < 1e-9);
  // Steps 1/99, 1/98, 1.97/97: the middle one.
  assert.ok(Math.abs(stats.medianUndercut! - 1 / 98) < 1e-9);
});

test('undercuts without a recorded origin count toward neither', () => {
  const records = [rec(0, 1, 100, 'start'), rec(2, 2, 99, 'beaten'), rec(4, 3, 98, 'beaten', true)];
  const stats = sideCompetition(records, false, T0, T0 + 24 * HOUR)!;
  assert.equal(stats.undercuts, 2);
  assert.equal(stats.repricers, 0);
  assert.equal(stats.newListingShare, 1);
});

test('coverage starts at the first record when it is inside the window', () => {
  const stats = sideCompetition([rec(12, 1, 100, 'start')], true, T0, T0 + 24 * HOUR)!;
  assert.ok(Math.abs(stats.coveredHours - 12 * 23.5 / 24) < 1e-9);
  assert.equal(stats.hoursPerUndercut, null);
  assert.equal(stats.medianUndercut, null);
});

test('drift follows the top toward the other side', () => {
  const now = T0 + 40 * HOUR;
  const sell = [rec(0, 1, 100, 'start'), rec(24, 2, 98, 'beaten')];
  assert.ok(Math.abs(driftPerDay(sell, false, T0, now)! - 0.02) < 1e-9);
  const buy = [rec(0, 1, 100, 'start'), rec(24, 2, 98, 'left')];
  assert.ok(Math.abs(driftPerDay(buy, true, T0, now)! + 0.02) < 1e-9);
});

test('drift needs a day plus a few hourly samples', () => {
  const records = [rec(0, 1, 100, 'start')];
  assert.equal(driftPerDay(records, false, T0, T0 + 28 * HOUR), null);
  assert.equal(driftPerDay(records, false, T0, T0 + 29 * HOUR), 0);
});

test('drift skips samples where the side was empty', () => {
  const records = [
    rec(0, 1, 100, 'start'),
    rec(24, null, null, 'left'),
    rec(30, 2, 90, 'start'),
  ];
  // Samples at 0..5 h end on an empty side; 6..11 h end at 90.
  assert.ok(Math.abs(driftPerDay(records, false, T0, T0 + 35 * HOUR)! - 0.1) < 1e-9);
});

test('tenures that started in the window and ended', () => {
  const records = [
    rec(-2, 1, 100, 'start'),
    rec(1, 2, 99, 'beaten'),
    rec(2, 2, 98, 'repriced'),
    rec(4, 3, 99, 'left'),
    rec(5, null, null, 'left'),
    rec(6, 4, 97, 'start'),
  ];
  assert.deepEqual(topTenures(records, T0), [
    { minutes: 180, beaten: false },
    { minutes: 60, beaten: false },
  ]);
  assert.deepEqual(topTenures(records, T0 - 3 * HOUR)[0], { minutes: 180, beaten: true });
});

test('heatmap counts undercuts by UTC weekday and hour', () => {
  const cells = undercutHeatmap(
    [rec(-1, 1, 1, 'beaten'), rec(13.5, 2, 1, 'beaten'), rec(13.9, 3, 1, 'beaten'),
      rec(25, 4, 1, 'left')],
    T0,
  );
  assert.equal(cells[0][13], 2);
  assert.equal(cells.flat().reduce((a, b) => a + b, 0), 2);
});
