import type { EsiAsset, EsiMarketOrder } from 'eve-esi';

export type StockMove = { time: number; typeId: number; quantity: number; isBuy: boolean };
export type PricePoint = { time: number; price: number | null };

/** Units per type in hangars and on the character's own sell orders. */
export function currentStock(
  assets: readonly EsiAsset[],
  orders: readonly EsiMarketOrder[],
): Map<number, number> {
  const stock = new Map<number, number>();
  const add = (typeId: number, quantity: number) =>
    stock.set(typeId, (stock.get(typeId) ?? 0) + quantity);
  for (const asset of assets) {
    if (asset.is_blueprint_copy !== true) {
      add(asset.type_id, asset.quantity);
    }
  }
  for (const order of orders) {
    if (!order.is_buy_order && !order.is_corporation) {
      add(order.type_id, order.volume_remain);
    }
  }
  return stock;
}

/**
 * Stock at `at`, rolled back from `now` by undoing every market trade after it. Stock that came
 * or went another way (contracts, industry, transfers) is not seen, so a type can go negative.
 */
export function stockAt(
  now: ReadonlyMap<number, number>,
  moves: readonly StockMove[],
  at: number,
): Map<number, number> {
  const stock = new Map(now);
  for (const move of moves) {
    if (move.time > at) {
      const signed = move.isBuy ? -move.quantity : move.quantity;
      stock.set(move.typeId, (stock.get(move.typeId) ?? 0) + signed);
    }
  }
  return stock;
}

/** The last point at or before `at`; `points` sorted by time. */
export function pointAt(points: readonly PricePoint[], at: number): PricePoint | undefined {
  let found: PricePoint | undefined;
  for (const point of points) {
    if (point.time > at) {
      break;
    }
    found = point;
  }
  return found;
}
