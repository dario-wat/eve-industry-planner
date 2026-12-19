import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FeeJournalRow,
  IssuedOrder,
  LinkTrade,
  linkFeesToOrders,
  linkTradesToOrders,
  OrderFeeLink,
  orderFeeShares,
} from './orderFees';

const JITA = 60003760;
const STRUCTURE = 1044752365771;
const T1 = '2026-12-01T10:00:00Z';
const T2 = '2026-12-02T10:00:00Z';

function fee(overrides: Partial<FeeJournalRow>): FeeJournalRow {
  return {
    journalId: 1,
    characterId: 7,
    date: T1,
    refType: 'brokers_fee',
    amount: 1025,
    structureId: null,
    ...overrides,
  };
}

function order(overrides: Partial<IssuedOrder>): IssuedOrder {
  return {
    orderId: 100,
    typeId: 34,
    locationId: JITA,
    isBuy: false,
    price: 1000,
    volumeTotal: 100,
    volumeRemain: 100,
    ...overrides,
  };
}

function link(overrides: Partial<OrderFeeLink>): OrderFeeLink {
  return {
    journalId: 1,
    characterId: 7,
    date: T1,
    orderId: 100,
    typeId: 34,
    isBuy: false,
    locationId: JITA,
    price: 1000,
    volumeTotal: 100,
    amount: 1000,
    ...overrides,
  };
}

function trade(overrides: Partial<LinkTrade>): LinkTrade {
  return {
    transactionId: 1,
    characterId: 7,
    typeId: 34,
    isBuy: false,
    date: '2026-12-01T12:00:00Z',
    quantity: 10,
    unitPrice: 1000,
    ...overrides,
  };
}

test('a fee goes to the one order issued in its second that its amount fits', () => {
  const orders = [
    order({ orderId: 100 }),
    order({ orderId: 101, price: 1, volumeTotal: 1, volumeRemain: 1 }),
    order({ orderId: 102, locationId: STRUCTURE }),
  ];
  const links = linkFeesToOrders([fee({})], date => (date === T1 ? orders : []));
  assert.deepEqual(links.map(l => l.orderId), [100]);
  assert.equal(links[0].price, 1000);
});

test('a fee that fits two orders is left out', () => {
  const orders = [order({ orderId: 100 }), order({ orderId: 101 })];
  assert.deepEqual(linkFeesToOrders([fee({})], () => orders), []);
});

test('a structure owner\'s broker fee follows the surcharge in the same second', () => {
  const orders = [order({ orderId: 200, locationId: STRUCTURE })];
  const links = linkFeesToOrders(
    [
      fee({ journalId: 1, amount: 100 }),
      fee({ journalId: 2, refType: 'market_provider_tax', amount: 500, structureId: STRUCTURE }),
    ],
    () => orders,
  );
  assert.deepEqual(links.map(l => [l.journalId, l.orderId]), [[2, 200], [1, 200]]);
});

test('trades go to the order whose price at the time matches', () => {
  const fees = [
    link({ orderId: 100, date: T1, price: 1000 }),
    link({ journalId: 2, orderId: 100, date: T2, price: 990 }),
    link({ journalId: 3, orderId: 101, date: T1, price: 1200 }),
  ];
  const links = linkTradesToOrders([
    trade({ transactionId: 1, date: '2026-12-01T12:00:00Z', unitPrice: 1000 }),
    trade({ transactionId: 2, date: '2026-12-02T12:00:00Z', unitPrice: 990 }),
    trade({ transactionId: 3, date: '2026-12-02T12:00:00Z', unitPrice: 1000 }),
    trade({ transactionId: 4, date: '2026-12-01T12:00:00Z', unitPrice: 1200.4 }),
    trade({ transactionId: 5, date: '2026-11-30T12:00:00Z', unitPrice: 1000 }),
    trade({ transactionId: 6, date: '2026-12-01T12:00:00Z', unitPrice: 1000, isBuy: true }),
  ], fees);
  assert.deepEqual([...links], [[1, 100], [4, 101], [2, 100]]);
});

test('a filled order takes no more trades, so a new order at the same price gets them', () => {
  const fees = [
    link({ orderId: 100, volumeTotal: 10 }),
    link({ journalId: 2, orderId: 101, date: T2, volumeTotal: 10 }),
  ];
  const links = linkTradesToOrders([
    trade({ transactionId: 1, date: '2026-12-01T12:00:00Z' }),
    trade({ transactionId: 2, date: '2026-12-02T12:00:00Z' }),
  ], fees);
  assert.deepEqual([...links], [[1, 100], [2, 101]]);
});

test('of two orders at the same price, the one issued first fills first', () => {
  const fees = [
    link({ orderId: 100, date: T2, volumeTotal: 10 }),
    link({ journalId: 2, orderId: 101, date: T1, volumeTotal: 10 }),
  ];
  const links = linkTradesToOrders([
    trade({ transactionId: 1, date: '2026-12-03T12:00:00Z', quantity: 10 }),
    trade({ transactionId: 2, date: '2026-12-03T13:00:00Z', quantity: 4 }),
  ], fees);
  assert.deepEqual([...links], [[1, 101], [2, 100]]);
});

test('order fees are shared per unit and the unfilled share of a closed order is sunk', () => {
  const fees = [
    link({ orderId: 100, amount: 600 }),
    link({ journalId: 2, orderId: 100, date: T2, amount: 400 }),
    link({ journalId: 3, orderId: 101, amount: 50 }),
  ];
  const trades = [trade({ transactionId: 1, quantity: 30 }), trade({ transactionId: 2 })];
  const { tradeFees, sunk } = orderFeeShares(
    fees,
    trades,
    new Map([[1, 100], [2, 101]]),
    new Set([101]),
  );
  assert.deepEqual([...tradeFees], [[1, 300], [2, 5]]);
  assert.deepEqual(sunk, [
    { orderId: 100, typeId: 34, locationId: JITA, date: T2, amount: 700 },
  ]);
});
