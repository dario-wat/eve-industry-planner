import { TradeBookOrderRes } from '@internal/shared';

/**
 * Your order as it stands now, from ESI's list (up to 20 minutes old) and the 5-minute book.
 * Null when the book was polled after the order was placed and no longer has it: it filled or was
 * cancelled. `covered` is whether the book includes the order's station.
 */
export function currentOrder(
  esiOrder: TradeBookOrderRes,
  bookOrder: TradeBookOrderRes | undefined,
  covered: boolean,
  bookObservedAt: string | null,
): TradeBookOrderRes | null {
  if (bookOrder === undefined) {
    const gone = covered && bookObservedAt !== null && esiOrder.issued < bookObservedAt;
    return gone ? null : esiOrder;
  }
  if (bookOrder.issued !== esiOrder.issued) {
    return bookOrder.issued > esiOrder.issued ? bookOrder : esiOrder;
  }
  return {
    ...bookOrder,
    volumeRemain: Math.min(bookOrder.volumeRemain, esiOrder.volumeRemain),
  };
}

const SAME_PRICE = 0.01;
/** An order this many times larger is the one worth moving, from any price. */
const CLEARLY_LARGER = 1.5;

export function isSamePrice(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(a, b) * SAME_PRICE;
}

/**
 * The order that follows the top: the best-priced one, the older at the same price. Once that is
 * outbid on the buy side, a larger order at about its price or a clearly larger one takes over,
 * because moving a few units is not worth the effort.
 */
export function leadOrder(
  orders: readonly TradeBookOrderRes[],
  bestCompeting: number | null,
): TradeBookOrderRes | undefined {
  const [best, ...rest] = [...orders].sort((a, b) =>
    (a.isBuy ? b.price - a.price : a.price - b.price)
      || a.issued.localeCompare(b.issued)
      || a.orderId - b.orderId);
  if (best === undefined || !best.isBuy || bestCompeting === null || best.price > bestCompeting) {
    return best;
  }
  return rest
    .filter((order) => order.volumeRemain >= best.volumeRemain * CLEARLY_LARGER
      || (order.volumeRemain > best.volumeRemain && isSamePrice(order.price, best.price)))
    .reduce((lead, order) => (order.volumeRemain > lead.volumeRemain ? order : lead), best);
}

/** The best price left once `units` are bought away. The best price if that empties the book. */
export function priceAfter(
  orders: readonly TradeBookOrderRes[],
  units: number,
): number | null {
  let total = 0;
  for (const order of orders) {
    total += order.volumeRemain;
    if (total > units) {
      return order.price;
    }
  }
  return orders[0]?.price ?? null;
}

/** 0 at the lowest, 1 at the highest, clamped. Null without a range. */
export function rangePosition(
  price: number | null,
  low: number | null,
  high: number | null,
): number | null {
  if (price === null || low === null || high === null || high <= low) {
    return null;
  }
  return Math.min(1, Math.max(0, (price - low) / (high - low)));
}
