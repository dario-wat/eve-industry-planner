import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScanOrder, tradeScanItems } from './tradeScan';

const JITA = 30000142;
const PERIMETER = 30000144;
const JITA_4_4 = 60003760;
const TTT = 1042508032148;
const STATION = { locationId: JITA_4_4, systemId: JITA };
const PERIMETER_TTT = { locationId: TTT, systemId: PERIMETER };
const JITA_OTHER_STATION = 60003757;

function order(overrides: Partial<ScanOrder> = {}): ScanOrder {
  return {
    typeId: 34,
    locationId: JITA_4_4,
    systemId: JITA,
    isBuy: false,
    price: 100,
    volumeRemain: 10,
    range: 'region',
    ...overrides,
  };
}

test('sell side: only sell orders at the station; best is the lowest, depth within 1%', () => {
  const [item] = tradeScanItems([
    order({ price: 100, volumeRemain: 10 }),
    order({ price: 101, volumeRemain: 20 }),
    order({ price: 102, volumeRemain: 40 }),
    order({ price: 90, locationId: TTT, systemId: PERIMETER }),
  ], STATION);
  assert.deepEqual(item, {
    typeId: 34,
    buy: null,
    sell: { bestPrice: 100, orderCount: 3, depth1Pct: 30, competition: null },
    flows: [],
  });
});

test('buy side: every buy order that reaches the station; best is the highest', () => {
  const [item] = tradeScanItems([
    order({ isBuy: true, price: 100, volumeRemain: 10, range: 'station' }),
    order({
      isBuy: true,
      price: 99.5,
      volumeRemain: 5,
      range: 'solarsystem',
      locationId: JITA_OTHER_STATION,
    }),
    order({ isBuy: true, price: 99, volumeRemain: 20, ...PERIMETER_TTT, range: '1' }),
    order({ isBuy: true, price: 120, ...PERIMETER_TTT, range: 'station' }),
    order({ isBuy: true, price: 110, locationId: JITA_OTHER_STATION, range: 'station' }),
  ], STATION);
  assert.deepEqual(item, {
    typeId: 34,
    buy: { bestPrice: 100, orderCount: 3, depth1Pct: 35, competition: null },
    sell: null,
    flows: [],
  });
});

test('items with no competing orders are left out', () => {
  assert.deepEqual(tradeScanItems([
    order({ typeId: 35, locationId: TTT, systemId: PERIMETER }),
  ], STATION), []);
});
