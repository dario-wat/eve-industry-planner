import type { EsiMarketOrder } from 'eve-esi';
import { OpenOrder, OrderBookEvent } from './diffOrderBook';
import { CloseEvidence } from './closeEvidence';
import { BookQuote } from './bookQuotes';
import { BookTop, TopChange } from './bookTops';

export type CloseRecord = { evidence: CloseEvidence; bookChangedAt: Date | null };

export function eventRow(observedAt: Date, item: OrderBookEvent) {
  return {
    observed_at: observedAt,
    kind: item.kind,
    order_id: item.orderId,
    type_id: item.typeId,
    location_id: item.locationId,
    is_buy: item.isBuy,
    price: item.price,
    previous_price: item.previousPrice,
    volume_remain: item.volumeRemain,
    previous_volume_remain: item.previousVolumeRemain,
    volume_delta: item.volumeDelta,
  };
}

export function closeRow(firstMissedAt: Date, { evidence, bookChangedAt }: CloseRecord) {
  const { order, survivor, relist } = evidence;
  return {
    order_id: order.orderId,
    first_missed_at: firstMissedAt,
    status: 'pending',
    book_changed_at: bookChangedAt,
    type_id: order.typeId,
    location_id: order.locationId,
    is_buy: order.isBuy,
    price: order.price,
    volume_remain: order.volumeRemain,
    volume_total: order.volumeTotal,
    min_volume: order.minVolume,
    range: order.range,
    issued: new Date(order.issued),
    duration: order.duration,
    better_orders_before: evidence.betterOrdersBefore,
    better_volume_before: evidence.betterVolumeBefore,
    best_price_after: evidence.bestPriceAfter,
    best_opposite_price_after: evidence.bestOppositePriceAfter,
    survivor_order_id: survivor?.orderId ?? null,
    survivor_price: survivor?.price ?? null,
    relist_order_id: relist?.orderId ?? null,
    relist_price: relist?.price ?? null,
    relist_volume: relist?.volumeTotal ?? null,
    poll_traded_volume: evidence.pollTradedVolume,
    nearest_traded_price: evidence.nearestTradedPrice,
    poll_missed_count: evidence.pollMissedCount,
  };
}

export function quoteRow(observedAt: Date, quote: BookQuote) {
  return {
    type_id: quote.typeId,
    location_id: quote.locationId,
    is_buy: quote.isBuy,
    observed_at: observedAt,
    best_price: quote.bestPrice,
    order_count: quote.orderCount,
    depth_1pct: quote.depth1Pct,
    depth_5pct: quote.depth5Pct,
  };
}

export type QuoteRow = {
  type_id: number;
  location_id: number | string;
  is_buy: boolean | number;
  best_price: number | null;
  order_count: number;
  depth_1pct: number | string;
  depth_5pct: number | string;
};

export function quoteFromRow(row: QuoteRow): BookQuote {
  return {
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    isBuy: Boolean(row.is_buy),
    bestPrice: row.best_price === null ? null : Number(row.best_price),
    orderCount: row.order_count,
    depth1Pct: asNumber(row.depth_1pct),
    depth5Pct: asNumber(row.depth_5pct),
  };
}

export function topChangeRow(observedAt: Date, top: TopChange) {
  return {
    type_id: top.typeId,
    location_id: top.locationId,
    is_buy: top.isBuy,
    observed_at: observedAt,
    order_id: top.orderId,
    price: top.price,
    cause: top.cause,
    new_order: top.newOrder,
  };
}

export type TopRow = {
  type_id: number;
  location_id: number | string;
  is_buy: boolean | number;
  order_id: number | string | null;
  price: number | null;
};

export function topFromRow(row: TopRow): BookTop {
  return {
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    isBuy: Boolean(row.is_buy),
    orderId: row.order_id === null ? null : asNumber(row.order_id),
    price: row.price === null ? null : Number(row.price),
  };
}

export type OpenOrderRow = {
  order_id: number | string;
  type_id: number;
  location_id: number | string;
  system_id: number;
  is_buy: boolean | number;
  price: number;
  volume_remain: number | string;
  volume_total: number | string;
  min_volume: number | string;
  range: string;
  issued: Date | string;
  duration: number;
  missing: boolean | number | null;
  observed_at: Date | string;
};

export function bookEntryFromEsi(
  order: EsiMarketOrder,
  systemId: number | undefined = order.system_id,
): OpenOrder {
  if (
    systemId === undefined
    || order.min_volume === undefined
    || order.is_buy_order === undefined
  ) {
    const missing = [
      systemId === undefined ? 'system_id' : '',
      order.min_volume === undefined ? 'min_volume' : '',
      order.is_buy_order === undefined ? 'is_buy_order' : '',
    ].filter((field) => field !== '').join(', ');
    throw new Error(`Order ${order.order_id} is missing ${missing}`);
  }
  return {
    orderId: order.order_id,
    typeId: order.type_id,
    locationId: order.location_id,
    systemId,
    isBuy: order.is_buy_order,
    price: order.price,
    volumeRemain: order.volume_remain,
    volumeTotal: order.volume_total,
    minVolume: order.min_volume,
    range: internRange(order.range),
    issued: issuedMs(order.issued),
    duration: order.duration,
    missing: false,
  };
}

export function openOrderRow(regionId: number, observedAt: Date, order: OpenOrder) {
  return {
    order_id: order.orderId,
    region_id: regionId,
    type_id: order.typeId,
    location_id: order.locationId,
    system_id: order.systemId,
    is_buy: order.isBuy,
    price: order.price,
    volume_remain: order.volumeRemain,
    volume_total: order.volumeTotal,
    min_volume: order.minVolume,
    range: order.range,
    issued: new Date(order.issued),
    duration: order.duration,
    missing: order.missing,
    observed_at: observedAt,
  };
}

export function openOrderFromRow(row: OpenOrderRow): OpenOrder {
  return {
    orderId: asNumber(row.order_id),
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    systemId: row.system_id,
    isBuy: Boolean(row.is_buy),
    price: row.price,
    volumeRemain: asNumber(row.volume_remain),
    volumeTotal: asNumber(row.volume_total),
    minVolume: asNumber(row.min_volume),
    range: internRange(row.range),
    issued: issuedMs(row.issued),
    duration: row.duration,
    missing: Boolean(row.missing),
  };
}

export function asNumber(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number, received ${String(value)}`);
  }
  return parsed;
}

function issuedMs(value: Date | string): number {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Bad issued time: ${String(value)}`);
  }
  return parsed;
}

const RANGES = new Map<string, string>();

/** Every parsed order gets its own copy of a range string; a book has only a few values. */
function internRange(range: string): string {
  const known = RANGES.get(range);
  if (known !== undefined) {
    return known;
  }
  RANGES.set(range, range);
  return range;
}
