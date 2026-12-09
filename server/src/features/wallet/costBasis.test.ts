import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fifoMatch } from './costBasis';

const trade = (
  transactionId: number,
  date: string,
  isBuy: boolean,
  quantity: number,
  unitPrice: number,
  brokerFee = 0,
) => ({ transactionId, typeId: 34, date, isBuy, quantity, unitPrice, brokerFee });

test('sales use the oldest purchases first, including their broker fees', () => {
  const { saleCosts, lots } = fifoMatch([
    trade(4, '2026-11-04T00:00:00Z', false, 15, 20),
    trade(1, '2026-11-01T00:00:00Z', true, 10, 5, 10),
    trade(2, '2026-11-02T00:00:00Z', true, 10, 8),
    trade(5, '2026-11-05T00:00:00Z', false, 10, 20),
  ]);
  assert.deepEqual(saleCosts.get(4), { quantity: 15, cost: 10 * 6 + 5 * 8 });
  assert.deepEqual(saleCosts.get(5), { quantity: 5, cost: 5 * 8 });
  assert.equal(lots.has(34), false);
});

test('a sale with nothing bought before it has no matched units', () => {
  const { saleCosts, lots } = fifoMatch([
    trade(1, '2026-11-01T00:00:00Z', false, 3, 20),
    trade(2, '2026-11-02T00:00:00Z', true, 3, 5),
  ]);
  assert.deepEqual(saleCosts.get(1), { quantity: 0, cost: 0 });
  assert.deepEqual(lots.get(34), [{ date: '2026-11-02T00:00:00Z', quantity: 3, unitCost: 5 }]);
});
