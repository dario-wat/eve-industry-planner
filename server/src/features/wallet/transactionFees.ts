import { TradeFeeType } from '@internal/shared';

export const TRADE_FEE_TYPES: TradeFeeType[] = [
  'brokers_fee',
  'market_provider_tax',
  'transaction_tax',
];

export const BROKER_FEE_TYPES: TradeFeeType[] = ['brokers_fee', 'market_provider_tax'];

export type FeeTrade = {
  characterId: number;
  date: string;
  isBuy: boolean;
  value: number;
};

/** Key for one character's calendar month (UTC), e.g. `1688205171|2026-11`. */
export function monthKey(characterId: number, date: string): string {
  return `${characterId}|${date.slice(0, 7)}`;
}

/**
 * Sales tax is journaled in the same second as its sale with no reference to it, so tax in one
 * second is split over that second's sales by value.
 */
export function salesTaxes(
  trades: FeeTrade[],
  taxes: { characterId: number; date: string; amount: number }[],
): number[] {
  const taxBySecond = new Map<string, number>();
  for (const tax of taxes) {
    addTo(taxBySecond, secondKey(tax.characterId, tax.date), tax.amount);
  }
  const salesBySecond = new Map<string, number>();
  for (const trade of trades.filter(t => !t.isBuy)) {
    addTo(salesBySecond, secondKey(trade.characterId, trade.date), trade.value);
  }
  return trades.map(trade => {
    const second = secondKey(trade.characterId, trade.date);
    const sales = salesBySecond.get(second) ?? 0;
    return trade.isBuy || sales === 0 ? 0 : (taxBySecond.get(second) ?? 0) * trade.value / sales;
  });
}

/**
 * Broker fees and structure tax have no link to an order, so each character's fees in a month are
 * spread over that month's trades by value. Keys are `monthKey`s; fees are positive.
 */
export function brokerFeeRates(
  feesByMonth: Map<string, number>,
  tradedByMonth: Map<string, number>,
): (trade: FeeTrade) => number {
  return trade => {
    const key = monthKey(trade.characterId, trade.date);
    const traded = tradedByMonth.get(key) ?? 0;
    return traded === 0 ? 0 : (feesByMonth.get(key) ?? 0) * trade.value / traded;
  };
}

function secondKey(characterId: number, date: string): string {
  return `${characterId}|${date}`;
}

function addTo<K>(map: Map<K, number>, key: K, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}
