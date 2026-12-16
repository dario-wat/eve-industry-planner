import { Op } from 'sequelize';
import type { EsiMarketOrder } from 'eve-esi';
import { TradeBookOrderRes } from '@internal/shared';
import { MarketOrderOpen } from './MarketOrderOpen';

export type StoredBook = { orders: TradeBookOrderRes[]; observedAt: string | null };

/** Open orders in the stored book (Jita and the Perimeter structures) for these types. */
export async function genStoredBook(typeIds: number[]): Promise<StoredBook> {
  if (typeIds.length === 0) {
    return { orders: [], observedAt: null };
  }
  const rows = await MarketOrderOpen.findAll({
    where: { type_id: { [Op.in]: typeIds }, missing: false },
    raw: true,
  });
  const observedAt = rows.reduce<number | null>((latest, row) => {
    const time = new Date(row.observed_at).getTime();
    return latest === null || time > latest ? time : latest;
  }, null);
  return {
    observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
    orders: rows.map((row) => ({
      orderId: Number(row.order_id),
      typeId: Number(row.type_id),
      locationId: Number(row.location_id),
      systemId: row.system_id,
      isBuy: Boolean(row.is_buy),
      price: row.price,
      volumeRemain: Number(row.volume_remain),
      minVolume: Number(row.min_volume),
      range: row.range,
      issued: new Date(row.issued).toISOString(),
    })),
  };
}

/** A live ESI order in the stored book's form, e.g. one at a station the book does not cover. */
export function bookOrderFromEsi(order: EsiMarketOrder, systemId: number): TradeBookOrderRes {
  return {
    orderId: order.order_id,
    typeId: order.type_id,
    locationId: order.location_id,
    systemId,
    isBuy: order.is_buy_order ?? false,
    price: order.price,
    volumeRemain: order.volume_remain,
    minVolume: order.min_volume ?? 1,
    range: order.range,
    issued: new Date(order.issued).toISOString(),
  };
}

export type StoredScanBook = { orders: ScanBookOrder[]; observedAt: string | null };

export type ScanBookOrder = Pick<
  TradeBookOrderRes,
  'typeId' | 'locationId' | 'systemId' | 'isBuy' | 'price' | 'volumeRemain' | 'range'
>;

/**
 * Every stored buy order and the sell orders at one location, with only the fields a scan needs.
 * The whole book is a few hundred thousand rows, so this skips building full order objects.
 */
export async function genStoredScanBook(
  sellLocationId: number,
  typeIds: readonly number[],
): Promise<StoredScanBook> {
  const rows = await MarketOrderOpen.findAll({
    attributes: [
      'type_id',
      'location_id',
      'system_id',
      'is_buy',
      'price',
      'volume_remain',
      'range',
      'observed_at',
    ],
    where: {
      missing: false,
      type_id: { [Op.in]: [...typeIds] },
      [Op.or]: [{ is_buy: true }, { location_id: sellLocationId }],
    },
    raw: true,
  });
  let observedAt: number | null = null;
  const orders: ScanBookOrder[] = [];
  for (const row of rows) {
    const time = new Date(row.observed_at).getTime();
    if (observedAt === null || time > observedAt) {
      observedAt = time;
    }
    orders.push({
      typeId: Number(row.type_id),
      locationId: Number(row.location_id),
      systemId: row.system_id,
      isBuy: Boolean(row.is_buy),
      price: row.price,
      volumeRemain: Number(row.volume_remain),
      range: row.range,
    });
  }
  return {
    orders,
    observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
  };
}
