import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TradeBookOrderRes } from '@internal/shared';
import { currentOrder, leadOrder, priceAfter, rangePosition } from './openOrders';

const order = (overrides: Partial<TradeBookOrderRes> = {}): TradeBookOrderRes => ({
  orderId: 1,
  typeId: 34,
  locationId: 60003760,
  systemId: 30000142,
  isBuy: true,
  price: 100,
  volumeRemain: 10,
  minVolume: 1,
  range: 'station',
  issued: '2026-12-14T10:00:00.000Z',
  ...overrides,
});

const POLLED = '2026-12-14T12:00:00.000Z';

test('an order the newer book no longer has is gone', () => {
  assert.equal(currentOrder(order(), undefined, true, POLLED), null);
});

test('an order placed after the poll, or where the book does not look, is kept', () => {
  const placedLater = order({ issued: '2026-12-14T12:01:00.000Z' });
  assert.equal(currentOrder(placedLater, undefined, true, POLLED), placedLater);
  const elsewhere = order();
  assert.equal(currentOrder(elsewhere, undefined, false, POLLED), elsewhere);
});

test('the later modification wins, and fills seen by either source are counted', () => {
  const repriced = order({ price: 110, issued: '2026-12-14T11:55:00.000Z' });
  assert.equal(currentOrder(order(), repriced, true, POLLED)!.price, 110);
  assert.equal(currentOrder(repriced, order(), true, POLLED)!.price, 110);
  assert.equal(currentOrder(order({ volumeRemain: 4 }), order(), true, POLLED)!.volumeRemain, 4);
});

test('the lead is the best price on its side, the older order on a tie', () => {
  const low = order({ orderId: 2, price: 90 });
  const late = order({ orderId: 3, issued: '2026-12-14T11:00:00.000Z' });
  assert.equal(leadOrder([low, late, order()], 120)!.orderId, 1);
  const sells = [low, order()].map((o) => ({ ...o, isBuy: false }));
  assert.equal(leadOrder(sells, 80)!.orderId, 2);
});

test('an outbid buy hands the lead to a larger order', () => {
  const lead = (others: Partial<TradeBookOrderRes>[], bestCompeting: number | null = 120) =>
    leadOrder([order(), ...others.map((o) => order({ orderId: 2, ...o }))], bestCompeting)!.orderId;
  assert.equal(lead([{ price: 80, volumeRemain: 15 }]), 2);
  assert.equal(lead([{ price: 80, volumeRemain: 14 }]), 1);
  assert.equal(lead([{ price: 99.5, volumeRemain: 11 }]), 2);
  assert.equal(lead([{ price: 80, volumeRemain: 50 }], 95), 1);
  assert.equal(lead([{ price: 80, volumeRemain: 50 }], null), 1);
});

test('a thin best sell order does not set the price', () => {
  const sells = [
    order({ isBuy: false, price: 50, volumeRemain: 1 }),
    order({ isBuy: false, price: 55, volumeRemain: 30 }),
  ];
  assert.equal(priceAfter(sells, 8), 55);
  assert.equal(priceAfter(sells, 0.5), 50);
  assert.equal(priceAfter(sells, 100), 50);
  assert.equal(priceAfter([], 8), null);
});

test('range position is clamped and needs a range', () => {
  assert.equal(rangePosition(150, 100, 200), 0.5);
  assert.equal(rangePosition(250, 100, 200), 1);
  assert.equal(rangePosition(100, 100, 100), null);
  assert.equal(rangePosition(null, 100, 200), null);
});
