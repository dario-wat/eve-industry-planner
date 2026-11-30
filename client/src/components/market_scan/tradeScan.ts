import { FeeRates, relistBudget, roundTrip, TradeScanRes } from '@internal/shared';
import { ScanRow } from './marketHistoryScan';

export type TradeTier = 'good' | 'middle' | 'bad';

export type TradeRow = {
  typeId: number;
  name: string;
  categoryId: number | null;
  medianIsk: number;
  medianUnits: number;
  /** Prices the trade is priced at: the book, held within the usual daily low and high. */
  buyPrice: number;
  sellPrice: number;
  /** Best competing orders in the book now. */
  bookBuy: number;
  bookSell: number;
  /** (sell - buy) / sell, for the book now and for the usual daily high and low. */
  bookSpread: number;
  historySpread: number | null;
  buyOrders: number;
  sellOrders: number;
  buyDepth: number;
  sellDepth: number;
  /** The volume share of median daily units; can be below 1. */
  unitsPerDay: number;
  profitPerUnit: number;
  margin: number;
  roi: number;
  profitPerDay: number;
  maxBuyRelists: number | null;
  maxSellRelists: number | null;
};

export type TradeRowOptions = {
  buyRates: FeeRates;
  sellRates: FeeRates;
  volumeShare: number;
};

/**
 * A buy order and a sell order for the rows that are in the scan (candidates) with orders on both
 * sides. A book price
 * outside the window's usual daily low and high is not what trades go through at (a lowball buy
 * nobody sells into, a sell side that just jumped), so the prices are held within that band.
 * Without history the book prices are used as they are.
 */
export function tradeRows(
  rows: readonly ScanRow[],
  scan: TradeScanRes,
  options: TradeRowOptions,
): TradeRow[] {
  const byType = new Map(scan.items.map((item) => [item.typeId, item]));
  const result: TradeRow[] = [];
  for (const row of rows) {
    const item = byType.get(row.typeId);
    if (item?.buy == null || item.sell == null) {
      continue;
    }
    const bookBuy = item.buy.bestPrice;
    const bookSell = item.sell.bestPrice;
    const buyPrice = row.medianLow == null ? bookBuy : Math.max(bookBuy, row.medianLow);
    const sellPrice = row.medianHigh == null ? bookSell : Math.min(bookSell, row.medianHigh);
    const unitsPerDay = row.medianUnits * options.volumeShare;
    const input = {
      buy: { price: buyPrice, rates: options.buyRates, mode: 'order' as const },
      sell: { price: sellPrice, rates: options.sellRates, mode: 'order' as const },
      // Fees are worked out on one order of a day's units.
      quantity: Math.max(1, Math.round(unitsPerDay)),
    };
    const trip = roundTrip(input);
    const budget = relistBudget(input);
    result.push({
      typeId: row.typeId,
      name: row.name,
      categoryId: row.categoryId,
      medianIsk: row.medianIsk,
      medianUnits: row.medianUnits,
      buyPrice,
      sellPrice,
      bookBuy,
      bookSell,
      bookSpread: (bookSell - bookBuy) / bookSell,
      historySpread: row.medianLow == null || row.medianHigh == null || row.medianHigh <= 0
        ? null
        : (row.medianHigh - row.medianLow) / row.medianHigh,
      buyOrders: item.buy.orderCount,
      sellOrders: item.sell.orderCount,
      buyDepth: item.buy.depth1Pct,
      sellDepth: item.sell.depth1Pct,
      unitsPerDay,
      profitPerUnit: trip.profitPerUnit,
      margin: trip.margin,
      roi: trip.roi,
      profitPerDay: trip.profitPerUnit * unitsPerDay,
      maxBuyRelists: budget.maxBuyRelists,
      maxSellRelists: budget.maxSellRelists,
    });
  }
  return result;
}

export type TradeFilters = {
  minMargin: number | null;
  minProfitPerDay: number | null;
  minUnitsPerDay: number | null;
};

export function filterTradeRows(rows: readonly TradeRow[], filters: TradeFilters): TradeRow[] {
  return rows.filter((row) =>
    (filters.minMargin == null || row.margin >= filters.minMargin)
    && (filters.minProfitPerDay == null || row.profitPerDay >= filters.minProfitPerDay)
    && (filters.minUnitsPerDay == null || row.unitsPerDay >= filters.minUnitsPerDay));
}

export const RELISTS_GOOD = 5;
export const RELISTS_BAD = 2;
export const ORDERS_GOOD = 5;
export const ORDERS_BAD = 20;
export const DEPTH_DAYS_GOOD = 1;
export const DEPTH_DAYS_BAD = 3;

/** By the side with fewer relists. */
export function relistsTier(row: TradeRow): TradeTier | null {
  if (row.maxBuyRelists === null || row.maxSellRelists === null) {
    return null;
  }
  const fewest = Math.min(row.maxBuyRelists, row.maxSellRelists);
  return fewest >= RELISTS_GOOD ? 'good' : fewest <= RELISTS_BAD ? 'bad' : 'middle';
}

/** By the side with more orders. */
export function ordersTier(row: TradeRow): TradeTier {
  const most = Math.max(row.buyOrders, row.sellOrders);
  return most <= ORDERS_GOOD ? 'good' : most >= ORDERS_BAD ? 'bad' : 'middle';
}

/** Days of market volume within 1% of the best price, on the deeper side. */
export function depthDays(row: TradeRow): number {
  const deepest = Math.max(row.buyDepth, row.sellDepth);
  return row.medianUnits > 0 ? deepest / row.medianUnits : Infinity;
}

export function depthTier(row: TradeRow): TradeTier {
  const days = depthDays(row);
  return days <= DEPTH_DAYS_GOOD ? 'good' : days > DEPTH_DAYS_BAD ? 'bad' : 'middle';
}
