import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowDays, flowWindow, windowFlows } from './tradeFlow';

const TODAY = Date.parse('2026-12-07T00:00:00Z');

test('a window covers only the full days the ledger has', () => {
  assert.deepEqual(flowWindow(7, TODAY, '2026-11-24'), { windowDays: 7, daysCovered: 7 });
  assert.deepEqual(flowWindow(30, TODAY, '2026-11-24'), { windowDays: 30, daysCovered: 13 });
  assert.deepEqual(flowWindow(7, TODAY, '2026-12-07'), { windowDays: 7, daysCovered: 0 });
  assert.deepEqual(flowWindow(7, TODAY, null), { windowDays: 7, daysCovered: 0 });
});

test('a window adds up the buckets up to its size and divides by its days covered', () => {
  const flows = windowFlows([
    { bucket: 7, type_id: 34, is_buy: 1, units: '70', unknown_units: '7' },
    { bucket: '30', type_id: 34, is_buy: 1, units: 60, unknown_units: null },
    { bucket: 30, type_id: 34, is_buy: 0, units: '130', unknown_units: '0' },
  ], [
    { windowDays: 7, daysCovered: 7 },
    { windowDays: 30, daysCovered: 13 },
    { windowDays: 90, daysCovered: 0 },
  ]);
  assert.deepEqual(flows.get(34), [
    {
      windowDays: 7,
      daysCovered: 7,
      buy: { units: 10, unknownUnits: 1 },
      sell: { units: 0, unknownUnits: 0 },
    },
    {
      windowDays: 30,
      daysCovered: 13,
      buy: { units: 10, unknownUnits: 7 / 13 },
      sell: { units: 10, unknownUnits: 0 },
    },
  ]);
  assert.equal(flows.has(35), false);
});

test('flow days keep the given dates and zero-fill', () => {
  const days = flowDays([
    { day: '2026-12-02', type_id: 34, is_buy: 1, units: 5, unknown_units: 1 },
    { day: '2026-11-01', type_id: 34, is_buy: 1, units: 9, unknown_units: 0 },
  ], ['2026-12-01', '2026-12-02']);
  assert.deepEqual(days.map((day) => day.date), ['2026-12-01', '2026-12-02']);
  assert.equal(days[0].buy.units, 0);
  assert.deepEqual(days[1].buy, { units: 5, unknownUnits: 1 });
});
