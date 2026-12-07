import {
  buyOrderReaches,
  CompetitionSideRes,
  TradeFlowWindowRes,
  TradeScanItemRes,
  TradeScanSideRes,
  TradeStation,
} from '@internal/shared';
import { ScanBookOrder } from '../market_order_book/storedBook';
import type { SidePair } from './TradeCompetitionService';

export type ScanOrder = ScanBookOrder;

/** Per item, the buy and sell orders a new order competes with at `station`. */
export function tradeScanItems(
  orders: readonly ScanOrder[],
  station: TradeStation,
  competition: ReadonlyMap<number, SidePair<CompetitionSideRes | null>> = new Map(),
  flows: ReadonlyMap<number, readonly TradeFlowWindowRes[]> = new Map(),
): TradeScanItemRes[] {
  const byType = new Map<number, { buy: ScanOrder[]; sell: ScanOrder[] }>();
  for (const order of orders) {
    const competes = order.isBuy
      ? buyOrderReaches(order, station)
      : order.locationId === station.locationId;
    if (!competes) {
      continue;
    }
    let sides = byType.get(order.typeId);
    if (sides === undefined) {
      sides = { buy: [], sell: [] };
      byType.set(order.typeId, sides);
    }
    (order.isBuy ? sides.buy : sides.sell).push(order);
  }
  return [...byType].map(([typeId, sides]) => {
    const fights = competition.get(typeId);
    return {
      typeId,
      buy: scanSide(sides.buy, true, fights?.buy ?? null),
      sell: scanSide(sides.sell, false, fights?.sell ?? null),
      flows: [...flows.get(typeId) ?? []],
    };
  });
}

function scanSide(
  orders: readonly ScanOrder[],
  isBuy: boolean,
  competition: CompetitionSideRes | null,
): TradeScanSideRes | null {
  if (orders.length === 0) {
    return null;
  }
  let bestPrice = orders[0].price;
  for (const order of orders) {
    bestPrice = isBuy ? Math.max(bestPrice, order.price) : Math.min(bestPrice, order.price);
  }
  const limit = isBuy ? bestPrice * 0.99 : bestPrice * 1.01;
  let depth1Pct = 0;
  for (const order of orders) {
    if (isBuy ? order.price >= limit : order.price <= limit) {
      depth1Pct += order.volumeRemain;
    }
  }
  return { bestPrice, orderCount: orders.length, depth1Pct, competition };
}
