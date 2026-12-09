export type CostTrade = {
  transactionId: number;
  typeId: number;
  date: string;
  isBuy: boolean;
  quantity: number;
  unitPrice: number;
  brokerFee: number;
};

/** Units of a sale matched to earlier purchases, and what those units cost including buy fees. */
export type SaleCost = { quantity: number; cost: number };

/**
 * First in, first out per item, pooled across characters. Units sold beyond what was bought
 * before them (built, looted, bought before the trades given) stay unmatched.
 */
export function fifoSaleCosts(trades: CostTrade[]): Map<number, SaleCost> {
  const sorted = [...trades].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.transactionId - b.transactionId);
  const lots = new Map<number, { quantity: number; unitCost: number }[]>();
  const costs = new Map<number, SaleCost>();
  for (const trade of sorted) {
    const itemLots = lots.get(trade.typeId) ?? [];
    lots.set(trade.typeId, itemLots);
    if (trade.isBuy) {
      itemLots.push({
        quantity: trade.quantity,
        unitCost: trade.unitPrice + trade.brokerFee / trade.quantity,
      });
      continue;
    }
    let remaining = trade.quantity;
    let cost = 0;
    while (remaining > 0 && itemLots.length > 0) {
      const lot = itemLots[0];
      const taken = Math.min(remaining, lot.quantity);
      cost += taken * lot.unitCost;
      remaining -= taken;
      lot.quantity -= taken;
      if (lot.quantity === 0) {
        itemLots.shift();
      }
    }
    costs.set(trade.transactionId, { quantity: trade.quantity - remaining, cost });
  }
  return costs;
}
