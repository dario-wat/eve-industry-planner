import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokerFeeRates, monthKey, salesTaxes } from './transactionFees';

test('sales tax goes to sales in the same second, split by value', () => {
  const taxes = salesTaxes(
    [
      { characterId: 1, date: '2026-11-28T05:00:00Z', isBuy: false, value: 300 },
      { characterId: 1, date: '2026-11-28T05:00:00Z', isBuy: false, value: 100 },
      { characterId: 1, date: '2026-11-28T05:00:00Z', isBuy: true, value: 600 },
      { characterId: 2, date: '2026-11-28T05:00:00Z', isBuy: false, value: 50 },
    ],
    [{ characterId: 1, date: '2026-11-28T05:00:00Z', amount: 20 }],
  );
  assert.deepEqual(taxes, [15, 5, 0, 0]);
});

test('broker fees are spread over the character\'s trades in the same month', () => {
  const fee = brokerFeeRates(
    new Map([[monthKey(1, '2026-11-01T00:00:00Z'), 10]]),
    new Map([[monthKey(1, '2026-11-01T00:00:00Z'), 1000], [monthKey(1, '2026-10-01'), 500]]),
  );
  assert.equal(fee({ characterId: 1, date: '2026-11-28T05:00:00Z', isBuy: true, value: 250 }), 2.5);
  assert.equal(fee({ characterId: 1, date: '2026-10-28T05:00:00Z', isBuy: true, value: 250 }), 0);
  assert.equal(fee({ characterId: 2, date: '2026-11-28T05:00:00Z', isBuy: true, value: 250 }), 0);
});
