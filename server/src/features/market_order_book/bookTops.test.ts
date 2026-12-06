import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BookTop, bookTops, topChangeCause, topChanges, topKey } from './bookTops';
import { OrderBookEntry } from './diffOrderBook';

const JITA_4_4 = 60003760;
const JITA = 30000142;
const TTT = 1042508032148;
const PERIMETER = 30000144;
const STATIONS = [
  { locationId: JITA_4_4, systemId: JITA },
  { locationId: TTT, systemId: PERIMETER },
];

let nextOrderId = 1;

function order(overrides: Partial<OrderBookEntry> = {}): OrderBookEntry {
  return {
    orderId: nextOrderId++,
    typeId: 34,
    locationId: JITA_4_4,
    systemId: JITA,
    isBuy: false,
    price: 100,
    volumeRemain: 10,
    volumeTotal: 10,
    minVolume: 1,
    range: 'station',
    issued: Date.parse('2026-01-01T00:00:00Z'),
    duration: 90,
    ...overrides,
  };
}

function top(overrides: Partial<BookTop> = {}): BookTop {
  return { typeId: 34, locationId: JITA_4_4, isBuy: false, orderId: 1, price: 100, ...overrides };
}

function topAt(tops: BookTop[], locationId: number, isBuy: boolean): BookTop {
  return tops.find((t) => t.locationId === locationId && t.isBuy === isBuy)!;
}

test('sell top is the cheapest sell order at the station only', () => {
  const cheapest = order({ price: 99 });
  const tops = bookTops(
    [order({ price: 100 }), cheapest, order({ locationId: TTT, systemId: PERIMETER, price: 90 })],
    new Set([34]),
    STATIONS,
  );
  assert.equal(topAt(tops, JITA_4_4, false).orderId, cheapest.orderId);
  assert.equal(topAt(tops, TTT, false).price, 90);
});

test('a ranged Perimeter buy order is the top at Jita 4-4', () => {
  const ranged = order({
    isBuy: true,
    locationId: TTT,
    systemId: PERIMETER,
    range: '1',
    price: 95,
  });
  const stationOnly = order({ isBuy: true, locationId: TTT, systemId: PERIMETER, price: 97 });
  const tops = bookTops(
    [order({ isBuy: true, price: 94 }), ranged, stationOnly],
    new Set([34]),
    STATIONS,
  );
  assert.equal(topAt(tops, JITA_4_4, true).orderId, ranged.orderId);
  assert.equal(topAt(tops, TTT, true).orderId, stationOnly.orderId);
});

test('at the same price the older order is on top', () => {
  const older = order({ price: 100, issued: Date.parse('2025-12-01T00:00:00Z') });
  const tops = bookTops([order({ price: 100 }), older], new Set([34]), STATIONS);
  assert.equal(topAt(tops, JITA_4_4, false).orderId, older.orderId);
});

test('empty sides and other types get null tops', () => {
  const tops = bookTops([order({ typeId: 35 })], new Set([34]), STATIONS);
  assert.equal(tops.length, 4);
  assert.ok(tops.every((t) => t.typeId === 34 && t.orderId === null && t.price === null));
});

test('change causes', () => {
  assert.equal(topChangeCause(undefined, top()), 'start');
  assert.equal(topChangeCause(undefined, top({ orderId: null, price: null })), null);
  assert.equal(topChangeCause(top(), top()), null);
  assert.equal(topChangeCause(top(), top({ price: 99 })), 'repriced');
  assert.equal(topChangeCause(top(), top({ orderId: 2, price: 99 })), 'beaten');
  assert.equal(topChangeCause(top(), top({ orderId: 2, price: 100 })), 'left');
  assert.equal(topChangeCause(top(), top({ orderId: 2, price: 101 })), 'left');
  assert.equal(topChangeCause(top(), top({ orderId: null, price: null })), 'left');
  assert.equal(topChangeCause(top({ orderId: null, price: null }), top()), 'start');
  assert.equal(
    topChangeCause(top({ isBuy: true }), top({ isBuy: true, orderId: 2, price: 101 })),
    'beaten',
  );
});

test('only changed tops are returned', () => {
  const same = top();
  const moved = top({ typeId: 35 });
  const last = new Map([same, moved].map((t) => [topKey(t), t]));
  const changes = topChanges([same, { ...moved, orderId: 9, price: 90 }], last, new Set([9]));
  assert.deepEqual(changes, [{ ...moved, orderId: 9, price: 90, cause: 'beaten', newOrder: true }]);
});
