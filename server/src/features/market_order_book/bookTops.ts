import { buyOrderReaches, TradeStation } from '@internal/shared';
import type { OrderBookEntry } from './diffOrderBook';

/** The order a new order has to beat at a trading station. Both null when the side is empty. */
export type BookTop = {
  typeId: number;
  /** The trading station, not where the order sits: ranged buy orders elsewhere count. */
  locationId: number;
  isBuy: boolean;
  orderId: number | null;
  price: number | null;
};

/**
 * Why the top changed since the last written row.
 * - start: the first row, or the side had been empty.
 * - beaten: a different order took the top at a better price.
 * - repriced: the order on top changed its own price.
 * - left: the order on top is gone or no longer best, and nobody beat it; or the side emptied.
 */
export type TopChangeCause = 'start' | 'beaten' | 'repriced' | 'left';

export type TopChange = BookTop & {
  cause: TopChangeCause;
  /** The order on top was listed since the last poll. */
  newOrder: boolean;
};

export function topKey(top: Pick<BookTop, 'typeId' | 'locationId' | 'isBuy'>): string {
  return `${top.typeId}:${top.locationId}:${top.isBuy ? 1 : 0}`;
}

type TopOrder = Pick<
  OrderBookEntry,
  'orderId' | 'typeId' | 'locationId' | 'systemId' | 'isBuy' | 'price' | 'range' | 'issued'
>;

/**
 * The top of both sides at every station, for every type asked for, empty sides included.
 * Buy side: the best buy order a seller at the station can fill. Sell side: the best sell order
 * at the station. At the same price the older order fills first.
 */
export function bookTops(
  orders: readonly TopOrder[],
  typeIds: ReadonlySet<number>,
  stations: readonly TradeStation[],
): BookTop[] {
  const best = new Map<string, TopOrder>();
  for (const order of orders) {
    if (!typeIds.has(order.typeId)) {
      continue;
    }
    for (const station of stations) {
      const competes = order.isBuy
        ? buyOrderReaches(order, station)
        : order.locationId === station.locationId;
      if (!competes) {
        continue;
      }
      const key = topKey({
        typeId: order.typeId,
        locationId: station.locationId,
        isBuy: order.isBuy,
      });
      const current = best.get(key);
      if (current === undefined || ahead(order, current)) {
        best.set(key, order);
      }
    }
  }

  const tops: BookTop[] = [];
  for (const typeId of typeIds) {
    for (const { locationId } of stations) {
      for (const isBuy of [false, true]) {
        const order = best.get(topKey({ typeId, locationId, isBuy }));
        tops.push({
          typeId,
          locationId,
          isBuy,
          orderId: order?.orderId ?? null,
          price: order?.price ?? null,
        });
      }
    }
  }
  return tops;
}

function ahead(order: TopOrder, other: TopOrder): boolean {
  if (order.price !== other.price) {
    return order.isBuy ? order.price > other.price : order.price < other.price;
  }
  if (order.issued !== other.issued) {
    return order.issued < other.issued;
  }
  return order.orderId < other.orderId;
}

/** The tops that differ from the last written row for their side, with the reason. */
export function topChanges(
  tops: readonly BookTop[],
  lastByKey: ReadonlyMap<string, BookTop>,
  newOrderIds: ReadonlySet<number>,
): TopChange[] {
  const changes: TopChange[] = [];
  for (const top of tops) {
    const cause = topChangeCause(lastByKey.get(topKey(top)), top);
    if (cause !== null) {
      const newOrder = top.orderId !== null && newOrderIds.has(top.orderId);
      changes.push({ ...top, cause, newOrder });
    }
  }
  return changes;
}

export function topChangeCause(last: BookTop | undefined, next: BookTop): TopChangeCause | null {
  if (last === undefined || last.orderId === null || last.price === null) {
    return next.orderId === null ? null : 'start';
  }
  if (next.orderId === null || next.price === null) {
    return 'left';
  }
  if (next.orderId === last.orderId) {
    return next.price === last.price ? null : 'repriced';
  }
  const better = next.isBuy ? next.price > last.price : next.price < last.price;
  return better ? 'beaten' : 'left';
}
