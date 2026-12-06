import { OrderBookEvent } from './diffOrderBook';
import { MarketTradeDaily } from './MarketTradeDaily';

// VALUES() rather than a row alias so the TiDB fallback accepts it too.
// LEAST/GREATEST return NULL if either side is NULL, hence the COALESCE pairs.
export const DAILY_UPSERT_SQL = (rowCount: number): string =>
  `INSERT INTO ${MarketTradeDaily.tableName} (day, type_id, is_buy, ` +
  'traded_volume, traded_isk, min_price, max_price, fill_count, ' +
  'closed_volume, closed_isk, closed_count) VALUES ' +
  Array.from({ length: rowCount }, () => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ') +
  ' ON DUPLICATE KEY UPDATE ' +
  'traded_volume = traded_volume + VALUES(traded_volume), ' +
  'traded_isk = traded_isk + VALUES(traded_isk), ' +
  'min_price = LEAST(COALESCE(min_price, VALUES(min_price)), ' +
  'COALESCE(VALUES(min_price), min_price)), ' +
  'max_price = GREATEST(COALESCE(max_price, VALUES(max_price)), ' +
  'COALESCE(VALUES(max_price), max_price)), ' +
  'fill_count = fill_count + VALUES(fill_count), ' +
  'closed_volume = closed_volume + VALUES(closed_volume), ' +
  'closed_isk = closed_isk + VALUES(closed_isk), ' +
  'closed_count = closed_count + VALUES(closed_count)';

/** Filled and cancelled outcome columns, set by the reconcile and added by the poll. */
export const ROLLUP_OUTCOME_COLUMNS =
  'filled_volume, filled_isk, filled_count, cancelled_volume, cancelled_count';

export const ROLLUP_OUTCOME_SELECT =
  "SUM(IF(outcome = 'filled', volume_remain, 0)), " +
  "SUM(IF(outcome = 'filled', volume_remain * price, 0)), " +
  "SUM(outcome = 'filled'), " +
  "SUM(IF(outcome = 'cancelled', volume_remain, 0)), " +
  "SUM(outcome = 'cancelled')";

export const ROLLUP_OUTCOME_REPLACE =
  'filled_volume = VALUES(filled_volume), filled_isk = VALUES(filled_isk), ' +
  'filled_count = VALUES(filled_count), cancelled_volume = VALUES(cancelled_volume), ' +
  'cancelled_count = VALUES(cancelled_count)';

export const ROLLUP_OUTCOME_ADD =
  'filled_volume = filled_volume + VALUES(filled_volume), ' +
  'filled_isk = filled_isk + VALUES(filled_isk), ' +
  'filled_count = filled_count + VALUES(filled_count), ' +
  'cancelled_volume = cancelled_volume + VALUES(cancelled_volume), ' +
  'cancelled_count = cancelled_count + VALUES(cancelled_count)';

export type DailyTradeRow = {
  typeId: number;
  isBuy: boolean;
  tradedVolume: number;
  tradedIsk: number;
  minPrice: number | null;
  maxPrice: number | null;
  fillCount: number;
  closedVolume: number;
  closedIsk: number;
  closedCount: number;
};

/** Leftover volume on expired orders is not counted anywhere. */
export function dailyTradeRows(events: readonly OrderBookEvent[]): DailyTradeRow[] {
  const byKey = new Map<string, DailyTradeRow>();
  for (const item of events) {
    if (item.kind !== 'traded' && item.kind !== 'ambiguous') {
      continue;
    }
    const key = `${item.typeId}:${item.isBuy ? 1 : 0}`;
    let row = byKey.get(key);
    if (row === undefined) {
      row = {
        typeId: item.typeId,
        isBuy: item.isBuy,
        tradedVolume: 0,
        tradedIsk: 0,
        minPrice: null,
        maxPrice: null,
        fillCount: 0,
        closedVolume: 0,
        closedIsk: 0,
        closedCount: 0,
      };
      byKey.set(key, row);
    }
    if (item.kind === 'traded') {
      const volume = item.volumeDelta ?? 0;
      row.tradedVolume += volume;
      row.tradedIsk += volume * item.price;
      row.minPrice = row.minPrice === null ? item.price : Math.min(row.minPrice, item.price);
      row.maxPrice = row.maxPrice === null ? item.price : Math.max(row.maxPrice, item.price);
      row.fillCount += 1;
    } else {
      row.closedVolume += item.volumeRemain;
      row.closedIsk += item.volumeRemain * item.price;
      row.closedCount += 1;
    }
  }
  return [...byKey.values()];
}
