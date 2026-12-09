import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holdingCosts } from './holdings';

const NOW = Date.parse('2026-12-08T00:00:00Z');
const LOTS = new Map([[34, [
  { date: '2026-06-01T00:00:00Z', quantity: 10, unitCost: 1 },
  { date: '2026-11-20T00:00:00Z', quantity: 10, unitCost: 2 },
  { date: '2026-12-05T00:00:00Z', quantity: 5, unitCost: 3 },
]]]);

test('held units come from the newest lots; the oldest are missing', () => {
  const [row] = holdingCosts(LOTS, new Map([[34, 12]]), NOW);
  assert.deepEqual(row, {
    typeId: 34,
    unsold: 25,
    held: 12,
    units: 12,
    cost: 5 * 3 + 7 * 2,
    oldestDate: '2026-11-20T00:00:00Z',
    costByAge: [15, 14, 0, 0],
    missingUnits: 13,
    missingCost: 3 * 2 + 10 * 1,
  });
});

test('holding more than the record shows only the recorded units', () => {
  const [row] = holdingCosts(LOTS, new Map([[34, 40]]), NOW);
  assert.equal(row.units, 25);
  assert.equal(row.missingUnits, 0);
  assert.deepEqual(row.costByAge, [15, 20, 0, 10]);
});

test('unknown holdings count every lot as held', () => {
  const [row] = holdingCosts(LOTS, null, NOW);
  assert.equal(row.held, null);
  assert.equal(row.units, 25);
  assert.equal(row.missingCost, 0);
});

test('nothing held makes every unit missing', () => {
  const [row] = holdingCosts(LOTS, new Map(), NOW);
  assert.equal(row.units, 0);
  assert.equal(row.oldestDate, null);
  assert.equal(row.missingUnits, 25);
});
