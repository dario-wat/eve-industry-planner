import type { OrderBookEntry } from './diffOrderBook';

/** One side of one type's book at one location. bestPrice is null when the side is empty. */
export type BookQuote = {
  typeId: number;
  locationId: number;
  isBuy: boolean;
  bestPrice: number | null;
  orderCount: number;
  /** Units within 1% of the best price. */
  depth1Pct: number;
  /** Units within 5% of the best price. */
  depth5Pct: number;
};

/** A depth move smaller than this share of the last written depth is not written. */
export const QUOTE_DEPTH_CHANGE = 0.1;

export function quoteKey(quote: Pick<BookQuote, 'typeId' | 'locationId' | 'isBuy'>): string {
  return `${quote.typeId}:${quote.locationId}:${quote.isBuy ? 1 : 0}`;
}

/** A quote for every type, location, and side asked for, empty sides included. */
export function bookQuotes(
  orders: readonly OrderBookEntry[],
  typeIds: ReadonlySet<number>,
  locationIds: readonly number[],
): BookQuote[] {
  const byKey = new Map<string, OrderBookEntry[]>();
  for (const order of orders) {
    if (!typeIds.has(order.typeId) || !locationIds.includes(order.locationId)) {
      continue;
    }
    const key = quoteKey(order);
    const side = byKey.get(key);
    if (side === undefined) {
      byKey.set(key, [order]);
    } else {
      side.push(order);
    }
  }

  const quotes: BookQuote[] = [];
  for (const typeId of typeIds) {
    for (const locationId of locationIds) {
      for (const isBuy of [false, true]) {
        quotes.push(sideQuote(typeId, locationId, isBuy, byKey.get(
          quoteKey({ typeId, locationId, isBuy }),
        ) ?? []));
      }
    }
  }
  return quotes;
}

function sideQuote(
  typeId: number,
  locationId: number,
  isBuy: boolean,
  orders: readonly OrderBookEntry[],
): BookQuote {
  if (orders.length === 0) {
    return {
      typeId,
      locationId,
      isBuy,
      bestPrice: null,
      orderCount: 0,
      depth1Pct: 0,
      depth5Pct: 0,
    };
  }
  let bestPrice = orders[0].price;
  for (const order of orders) {
    bestPrice = isBuy ? Math.max(bestPrice, order.price) : Math.min(bestPrice, order.price);
  }
  const within = (share: number): number => {
    const limit = isBuy ? bestPrice * (1 - share) : bestPrice * (1 + share);
    let units = 0;
    for (const order of orders) {
      if (isBuy ? order.price >= limit : order.price <= limit) {
        units += order.volumeRemain;
      }
    }
    return units;
  };
  return {
    typeId,
    locationId,
    isBuy,
    bestPrice,
    orderCount: orders.length,
    depth1Pct: within(0.01),
    depth5Pct: within(0.05),
  };
}

/**
 * Compared with the last written quote, not the previous poll, so a slow drift
 * in depth is still written once it adds up.
 */
export function quoteChanged(last: BookQuote | undefined, next: BookQuote): boolean {
  if (last === undefined) {
    return next.orderCount > 0;
  }
  return last.bestPrice !== next.bestPrice
    || last.orderCount !== next.orderCount
    || relativeChange(last.depth1Pct, next.depth1Pct) > QUOTE_DEPTH_CHANGE
    || relativeChange(last.depth5Pct, next.depth5Pct) > QUOTE_DEPTH_CHANGE;
}

export function changedQuotes(
  next: readonly BookQuote[],
  lastByKey: ReadonlyMap<string, BookQuote>,
): BookQuote[] {
  return next.filter((quote) => quoteChanged(lastByKey.get(quoteKey(quote)), quote));
}

function relativeChange(previous: number, next: number): number {
  if (previous === next) {
    return 0;
  }
  return Math.abs(next - previous) / Math.max(previous, next);
}
