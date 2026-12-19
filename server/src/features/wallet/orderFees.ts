import { isStation } from '../../lib/eveUtil';

export type FeeJournalRow = {
  journalId: number;
  characterId: number;
  date: string;
  refType: string;
  /** Positive. */
  amount: number;
  /** `context_id` of structure tax rows. */
  structureId: number | null;
};

export type IssuedOrder = {
  orderId: number;
  typeId: number;
  locationId: number;
  isBuy: boolean;
  price: number;
  volumeTotal: number;
  volumeRemain: number;
};

export type OrderFeeLink = {
  journalId: number;
  characterId: number;
  date: string;
  orderId: number;
  typeId: number;
  isBuy: boolean;
  locationId: number;
  price: number;
  volumeTotal: number;
  amount: number;
};

export type LinkTrade = {
  transactionId: number;
  characterId: number;
  typeId: number;
  isBuy: boolean;
  date: string;
  quantity: number;
  unitPrice: number;
};

/**
 * Fee over order value, from a modify at the lowest rate (20% of the 0.5% SCC surcharge) to a new
 * order at a 1.2% broker rate. Wider bounds link fewer fees, because more orders of strangers
 * issued in the same second fit too. Fees of a character paying more stay unlinked.
 */
const MIN_FEE_RATE = 0.0005;
const MAX_FEE_RATE = 0.012;

/** Wallet unit prices were stored rounded to whole ISK before 8 Dec 2026. */
const PRICE_TOLERANCE = 0.5;

/**
 * Placing or modifying an order sets its `issued` to that second and charges the fee in the same
 * second, so a fee belongs to the stored order issued then at the fee's location whose value the
 * fee fits. A structure charges its owner's broker fee as a `brokers_fee` in the same second as
 * the SCC surcharge; that one follows the surcharge's order. Fees with no single match are left
 * out.
 */
export function linkFeesToOrders(
  fees: FeeJournalRow[],
  ordersIssuedAt: (date: string) => IssuedOrder[],
): OrderFeeLink[] {
  const surchargeSeconds = new Set(fees
    .filter(fee => fee.refType === 'market_provider_tax')
    .map(fee => secondKey(fee.characterId, fee.date)));
  const links: OrderFeeLink[] = [];
  const surchargeOrders = new Map<string, IssuedOrder>();
  const ownerFees: FeeJournalRow[] = [];

  for (const fee of fees) {
    const second = secondKey(fee.characterId, fee.date);
    if (fee.refType === 'brokers_fee' && surchargeSeconds.has(second)) {
      ownerFees.push(fee);
      continue;
    }
    const candidates = ordersIssuedAt(fee.date).filter(order =>
      (fee.refType === 'market_provider_tax'
        ? order.locationId === fee.structureId
        : isStation(order.locationId))
      && (fitsFee(fee.amount, order.price * order.volumeTotal)
        || fitsFee(fee.amount, order.price * order.volumeRemain)));
    if (candidates.length !== 1) {
      continue;
    }
    links.push(link(fee, candidates[0]));
    if (fee.refType === 'market_provider_tax') {
      surchargeOrders.set(second, candidates[0]);
    }
  }
  for (const fee of ownerFees) {
    const order = surchargeOrders.get(secondKey(fee.characterId, fee.date));
    if (order !== undefined) {
      links.push(link(fee, order));
    }
  }
  return links;
}

/**
 * A fill happens at its order's price, and an order's price changes only by a modify, which pays a
 * fee. So a trade belongs to the character's order for the item and side whose price at the time
 * of the trade, from its fees, equals the trade's. Orders already filled are skipped. Of several
 * at the same price the game fills the one issued first, and a modify resets that time.
 */
export function linkTradesToOrders(
  trades: LinkTrade[],
  fees: OrderFeeLink[],
): Map<number, number> {
  const orders = new Map<number, { key: string; volumeTotal: number; prices: OrderFeeLink[] }>();
  for (const fee of fees) {
    const order = orders.get(fee.orderId) ?? {
      key: sideKey(fee.characterId, fee.typeId, fee.isBuy),
      volumeTotal: fee.volumeTotal,
      prices: [],
    };
    order.prices.push(fee);
    orders.set(fee.orderId, order);
  }
  const ordersBySide = new Map<string, number[]>();
  for (const [orderId, order] of orders) {
    order.prices.sort((a, b) => compare(a.date, b.date));
    ordersBySide.set(order.key, [...(ordersBySide.get(order.key) ?? []), orderId]);
  }

  const filled = new Map<number, number>();
  const tradeOrders = new Map<number, number>();
  const sorted = [...trades].sort((a, b) =>
    compare(a.date, b.date) || a.transactionId - b.transactionId);
  for (const trade of sorted) {
    let match: { orderId: number; issued: string } | null = null;
    for (const orderId of ordersBySide.get(sideKey(trade.characterId, trade.typeId, trade.isBuy))
      ?? []) {
      const order = orders.get(orderId)!;
      const current = feeAt(order.prices, trade.date);
      if (current === null
        || Math.abs(current.price - trade.unitPrice) > PRICE_TOLERANCE
        || (filled.get(orderId) ?? 0) >= order.volumeTotal) {
        continue;
      }
      if (match === null || compare(current.date, match.issued) < 0) {
        match = { orderId, issued: current.date };
      }
    }
    if (match === null) {
      continue;
    }
    tradeOrders.set(trade.transactionId, match.orderId);
    filled.set(match.orderId, (filled.get(match.orderId) ?? 0) + trade.quantity);
  }
  return tradeOrders;
}

export type SunkOrderFee = {
  orderId: number;
  typeId: number;
  locationId: number;
  /** The order's last fee. */
  date: string;
  amount: number;
};

/**
 * Each unit of an order carries an equal share of all the order's fees. Filled units pass theirs
 * to their trades. Once the order is gone, the share of the units that never filled is sunk.
 */
export function orderFeeShares(
  fees: OrderFeeLink[],
  trades: LinkTrade[],
  tradeOrders: Map<number, number>,
  openOrderIds: Set<number>,
): { tradeFees: Map<number, number>; sunk: SunkOrderFee[] } {
  const orders = new Map<number, { fees: number; last: OrderFeeLink; filled: number }>();
  for (const fee of fees) {
    const order = orders.get(fee.orderId) ?? { fees: 0, last: fee, filled: 0 };
    order.fees += fee.amount;
    if (compare(fee.date, order.last.date) > 0) {
      order.last = fee;
    }
    orders.set(fee.orderId, order);
  }
  const tradesById = new Map(trades.map(trade => [trade.transactionId, trade]));
  for (const [transactionId, orderId] of tradeOrders) {
    orders.get(orderId)!.filled += tradesById.get(transactionId)?.quantity ?? 0;
  }
  const units = (order: { last: OrderFeeLink; filled: number }) =>
    Math.max(order.last.volumeTotal, order.filled);

  const tradeFees = new Map<number, number>();
  for (const [transactionId, orderId] of tradeOrders) {
    const order = orders.get(orderId)!;
    const quantity = tradesById.get(transactionId)?.quantity ?? 0;
    tradeFees.set(transactionId, order.fees * quantity / units(order));
  }
  const sunk: SunkOrderFee[] = [];
  for (const [orderId, order] of orders) {
    const unfilled = units(order) - order.filled;
    if (openOrderIds.has(orderId) || unfilled === 0) {
      continue;
    }
    sunk.push({
      orderId,
      typeId: order.last.typeId,
      locationId: order.last.locationId,
      date: order.last.date,
      amount: order.fees * unfilled / units(order),
    });
  }
  return { tradeFees, sunk };
}

function fitsFee(fee: number, value: number): boolean {
  const rate = fee / value;
  return rate >= MIN_FEE_RATE && rate <= MAX_FEE_RATE;
}

function feeAt(prices: OrderFeeLink[], date: string): OrderFeeLink | null {
  let current: OrderFeeLink | null = null;
  for (const fee of prices) {
    if (compare(fee.date, date) > 0) {
      break;
    }
    current = fee;
  }
  return current;
}

function link(fee: FeeJournalRow, order: IssuedOrder): OrderFeeLink {
  return {
    journalId: fee.journalId,
    characterId: fee.characterId,
    date: fee.date,
    orderId: order.orderId,
    typeId: order.typeId,
    isBuy: order.isBuy,
    locationId: order.locationId,
    price: order.price,
    volumeTotal: order.volumeTotal,
    amount: fee.amount,
  };
}

function secondKey(characterId: number, date: string): string {
  return `${characterId}|${date}`;
}

function sideKey(characterId: number, typeId: number, isBuy: boolean): string {
  return `${characterId}|${typeId}|${isBuy}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
