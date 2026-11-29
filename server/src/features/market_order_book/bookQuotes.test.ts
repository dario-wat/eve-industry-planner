import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BookQuote, bookQuotes, changedQuotes, quoteChanged, quoteKey } from './bookQuotes';
import { OrderBookEntry } from './diffOrderBook';

const JITA_4_4 = 60003760;
const TTT = 1042508032148;

let nextOrderId = 1;

function order(overrides: Partial<OrderBookEntry> = {}): OrderBookEntry {
  return {
    orderId: nextOrderId++,
    typeId: 34,
    locationId: JITA_4_4,
    systemId: 30000142,
    isBuy: false,
    price: 100,
    volumeRemain: 10,
    volumeTotal: 10,
    minVolume: 1,
    range: 'region',
    issued: Date.parse('2026-01-01T00:00:00Z'),
    duration: 90,
    ...overrides,
  };
}

function quote(overrides: Partial<BookQuote> = {}): BookQuote {
  return {
    typeId: 34,
    locationId: JITA_4_4,
    isBuy: false,
    bestPrice: 100,
    orderCount: 3,
    depth1Pct: 1000,
    depth5Pct: 5000,
    ...overrides,
  };
}

function find(quotes: BookQuote[], locationId: number, isBuy: boolean): BookQuote {
  const found = quotes.find((item) => item.locationId === locationId && item.isBuy === isBuy);
  assert.ok(found);
  return found;
}

test('sell side: lowest price is best, depth counts units within 1% and 5% above it', () => {
  const quotes = bookQuotes([
    order({ price: 100, volumeRemain: 10 }),
    order({ price: 101, volumeRemain: 20 }),
    order({ price: 104, volumeRemain: 40 }),
    order({ price: 106, volumeRemain: 80 }),
  ], new Set([34]), [JITA_4_4]);
  assert.deepEqual(find(quotes, JITA_4_4, false), quote({
    bestPrice: 100,
    orderCount: 4,
    depth1Pct: 30,
    depth5Pct: 70,
  }));
});

test('buy side: highest price is best, depth counts units within 1% and 5% below it', () => {
  const quotes = bookQuotes([
    order({ isBuy: true, price: 100, volumeRemain: 10 }),
    order({ isBuy: true, price: 99, volumeRemain: 20 }),
    order({ isBuy: true, price: 96, volumeRemain: 40 }),
    order({ isBuy: true, price: 94, volumeRemain: 80 }),
  ], new Set([34]), [JITA_4_4]);
  assert.deepEqual(find(quotes, JITA_4_4, true), quote({
    isBuy: true,
    bestPrice: 100,
    orderCount: 4,
    depth1Pct: 30,
    depth5Pct: 70,
  }));
});

test('every requested type, location and side gets a quote; others are ignored', () => {
  const quotes = bookQuotes([
    order({ locationId: TTT, price: 90 }),
    order({ typeId: 35 }),
    order({ locationId: 60008494 }),
  ], new Set([34]), [JITA_4_4, TTT]);
  assert.equal(quotes.length, 4);
  assert.equal(find(quotes, TTT, false).bestPrice, 90);
  assert.deepEqual(find(quotes, JITA_4_4, false), quote({
    bestPrice: null,
    orderCount: 0,
    depth1Pct: 0,
    depth5Pct: 0,
  }));
});

test('first quote is written only when the side has orders', () => {
  assert.equal(quoteChanged(undefined, quote()), true);
  assert.equal(quoteChanged(undefined, quote({ bestPrice: null, orderCount: 0 })), false);
});

test('best price or order count changes are always written', () => {
  assert.equal(quoteChanged(quote(), quote({ bestPrice: 99.99 })), true);
  assert.equal(quoteChanged(quote(), quote({ orderCount: 4 })), true);
  assert.equal(quoteChanged(quote(), quote({ bestPrice: null, orderCount: 0 })), true);
});

test('depth is written only when it moves more than 10% from the last written quote', () => {
  assert.equal(quoteChanged(quote(), quote({ depth1Pct: 1100 })), false);
  assert.equal(quoteChanged(quote(), quote({ depth1Pct: 1112 })), true);
  assert.equal(quoteChanged(quote(), quote({ depth5Pct: 4500 })), false);
  assert.equal(quoteChanged(quote(), quote({ depth5Pct: 4400 })), true);
  assert.equal(quoteChanged(quote({ depth1Pct: 0 }), quote({ depth1Pct: 1 })), true);
});

test('changedQuotes keeps only quotes that differ from the last written one', () => {
  const last = quote();
  const lastByKey = new Map([[quoteKey(last), last]]);
  const changed = changedQuotes([
    quote({ depth1Pct: 1050 }),
    quote({ isBuy: true, bestPrice: 90 }),
    quote({ locationId: TTT, bestPrice: null, orderCount: 0, depth1Pct: 0, depth5Pct: 0 }),
  ], lastByKey);
  assert.deepEqual(changed, [quote({ isBuy: true, bestPrice: 90 })]);
});
