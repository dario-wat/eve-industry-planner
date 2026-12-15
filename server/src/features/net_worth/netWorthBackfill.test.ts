import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EsiAsset, EsiMarketOrder } from 'eve-esi';
import { currentStock, pointAt, stockAt } from './netWorthBackfill';

function asset(typeId: number, quantity: number, isBlueprintCopy?: boolean): EsiAsset {
  return {
    is_blueprint_copy: isBlueprintCopy,
    is_singleton: false,
    item_id: 1,
    location_flag: 'Hangar',
    location_id: 60003760,
    location_type: 'station',
    quantity,
    type_id: typeId,
  };
}

function order(overrides: Partial<EsiMarketOrder>): EsiMarketOrder {
  return {
    duration: 90,
    is_corporation: false,
    issued: '2026-01-01T00:00:00Z',
    location_id: 60003760,
    order_id: 1,
    price: 10,
    range: 'station',
    region_id: 10000002,
    type_id: 34,
    volume_remain: 5,
    volume_total: 100,
    ...overrides,
  };
}

test('current stock adds own sell orders to assets, without copies or buy orders', () => {
  assert.deepEqual(
    currentStock(
      [asset(34, 10), asset(34, 2), asset(35, 1, true)],
      [order({}), order({ is_buy_order: true }), order({ is_corporation: true })],
    ),
    new Map([[34, 17]]),
  );
});

test('stock at a past time undoes only the trades after it', () => {
  const moves = [
    { time: 1, typeId: 34, quantity: 100, isBuy: true },
    { time: 5, typeId: 34, quantity: 30, isBuy: true },
    { time: 6, typeId: 34, quantity: 10, isBuy: false },
    { time: 7, typeId: 35, quantity: 4, isBuy: false },
  ];
  assert.deepEqual(
    stockAt(new Map([[34, 120]]), moves, 5),
    new Map([[34, 130], [35, 4]]),
  );
});

test('the price point at a time is the last one not after it', () => {
  const points = [{ time: 1, price: 10 }, { time: 5, price: null }, { time: 9, price: 12 }];
  assert.equal(pointAt(points, 0), undefined);
  assert.deepEqual(pointAt(points, 5), { time: 5, price: null });
  assert.deepEqual(pointAt(points, 8), { time: 5, price: null });
});
