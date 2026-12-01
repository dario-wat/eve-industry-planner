import {
  CompetitionSideRes,
  FeeRates,
  relistBudget,
  roundTrip,
  TradeScanRes,
} from '@internal/shared';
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
  buyCompetition: CompetitionSideRes | null;
  sellCompetition: CompetitionSideRes | null;
  /**
   * ISK per unit the tops on both sides move toward each other in a day, over profit per unit:
   * how much of the profit a day of following the top costs. Null without drift on a side.
   */
  driftOfProfit: number | null;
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
    const buyCompetition = item.buy.competition;
    const sellCompetition = item.sell.competition;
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
      buyCompetition,
      sellCompetition,
      driftOfProfit: driftOfProfit(
        buyCompetition?.driftPerDay ?? null,
        sellCompetition?.driftPerDay ?? null,
        buyPrice,
        sellPrice,
        trip.profitPerUnit,
      ),
    });
  }
  return result;
}

/** A top moving away from the other side is no cost, so only moves toward it count. */
function driftOfProfit(
  buyDrift: number | null,
  sellDrift: number | null,
  buyPrice: number,
  sellPrice: number,
  profitPerUnit: number,
): number | null {
  if (buyDrift === null || sellDrift === null) {
    return null;
  }
  const iskPerDay = Math.max(0, buyDrift) * buyPrice + Math.max(0, sellDrift) * sellPrice;
  return profitPerUnit > 0 ? iskPerDay / profitPerUnit : Infinity;
}

/** The faster-moving side's drift; null when neither side has one. */
export function worstDrift(row: TradeRow): number | null {
  const drifts = [row.buyCompetition?.driftPerDay, row.sellCompetition?.driftPerDay]
    .filter((drift): drift is number => drift != null);
  return drifts.length === 0 ? null : Math.max(...drifts);
}

export type TradeFilters = {
  minMargin: number | null;
  minProfitPerDay: number | null;
  minUnitsPerDay: number | null;
  /** Rows without a drift yet are kept. */
  maxDriftPerDay: number | null;
};

export function filterTradeRows(rows: readonly TradeRow[], filters: TradeFilters): TradeRow[] {
  return rows.filter((row) => {
    const drift = worstDrift(row);
    return (filters.minMargin == null || row.margin >= filters.minMargin)
      && (filters.minProfitPerDay == null || row.profitPerDay >= filters.minProfitPerDay)
      && (filters.minUnitsPerDay == null || row.unitsPerDay >= filters.minUnitsPerDay)
      && (filters.maxDriftPerDay == null || drift === null || drift <= filters.maxDriftPerDay);
  });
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

export const UNDERCUT_HOURS_GOOD = 12;
export const UNDERCUT_HOURS_BAD = 1;
export const DRIFT_OF_PROFIT_GOOD = 0.25;
export const DRIFT_OF_PROFIT_BAD = 0.75;

/** Hours between undercuts on the more contested side; Infinity when neither was undercut. */
export function undercutHours(row: TradeRow): number | null {
  const sides = [row.buyCompetition, row.sellCompetition];
  if (sides.some((side) => side === null)) {
    return null;
  }
  return Math.min(...sides.map((side) => side!.hoursPerUndercut ?? Infinity));
}

export function undercutTier(row: TradeRow): TradeTier | null {
  const hours = undercutHours(row);
  if (hours === null) {
    return null;
  }
  return hours >= UNDERCUT_HOURS_GOOD ? 'good' : hours < UNDERCUT_HOURS_BAD ? 'bad' : 'middle';
}

export function driftTier(row: TradeRow): TradeTier | null {
  const share = row.driftOfProfit;
  if (share === null) {
    return null;
  }
  return share <= DRIFT_OF_PROFIT_GOOD ? 'good' : share >= DRIFT_OF_PROFIT_BAD ? 'bad' : 'middle';
}
