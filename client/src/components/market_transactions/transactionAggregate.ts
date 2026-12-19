import { TransactionsPageRes, TradeFeeType } from '@internal/shared';
import { groupBy } from 'underscore';

export type Transaction = TransactionsPageRes['transactions'][number];
export type SunkFee = TransactionsPageRes['sunkFees'][number];

export type ItemAggregate = {
  typeId: number;
  categoryId: number | undefined;
  name: string;
  bought: number;
  sold: number;
  /** Bought minus sold in the range; negative when older stock was sold. */
  netQuantity: number;
  avgBuy: number | null;
  avgSell: number | null;
  /** FIFO cost per sold unit that was matched to an earlier purchase. */
  avgCost: number | null;
  fees: number;
  heldValue: number | null;
  netProfit: number | null;
  margin: number | null;
};

type FeeLabel = TradeFeeType | 'broker_and_structure';

export type TransactionTotals = {
  trades: number;
  sales: number;
  purchases: number;
  fees: number;
  feesByType: { type: FeeLabel; amount: number }[];
  /** True when fees are this page's per-trade shares rather than the journal totals. */
  feesEstimated: boolean;
  netProfit: number;
};

export const FEE_LABELS: Record<FeeLabel, string> = {
  brokers_fee: 'Broker fees',
  market_provider_tax: 'Structure tax',
  transaction_tax: 'Sales tax',
  broker_and_structure: 'Broker fees + structure tax',
};

const value = (t: Transaction) => t.quantity * t.unitPrice;
const total = <T>(rows: T[], amount: (row: T) => number) =>
  rows.reduce((sum, row) => sum + amount(row), 0);

export function aggregateByItem(transactions: Transaction[], sunkFees: SunkFee[]): ItemAggregate[] {
  const sunkByType = new Map<number, number>();
  for (const fee of sunkFees) {
    sunkByType.set(fee.typeId, (sunkByType.get(fee.typeId) ?? 0) + fee.amount);
  }
  return Object.values(groupBy(transactions, 'typeId')).map(rows => {
    const sunk = sunkByType.get(rows[0].typeId) ?? 0;
    const buys = rows.filter(t => t.isBuy);
    const sells = rows.filter(t => !t.isBuy);
    const bought = total(buys, t => t.quantity);
    const sold = total(sells, t => t.quantity);
    const buyValue = total(buys, value);
    const sellValue = total(sells, value);
    const avgBuy = bought > 0 ? buyValue / bought : null;
    const netQuantity = bought - sold;
    const costedSales = sells.filter(t => t.profit !== null);
    const netProfit = costedSales.length > 0 || sunk > 0
      ? total(costedSales, t => t.profit ?? 0) - sunk
      : null;
    const matched = total(sells, t => t.matchedQuantity);
    const matchedSales = total(sells, t => t.matchedQuantity * t.unitPrice);
    return {
      typeId: rows[0].typeId,
      categoryId: rows[0].categoryId,
      name: rows[0].name,
      bought,
      sold,
      netQuantity,
      avgBuy,
      avgSell: sold > 0 ? sellValue / sold : null,
      avgCost: matched > 0 ? total(sells, t => t.matchedCost) / matched : null,
      fees: total(rows, t => t.salesTax + t.brokerFee) + sunk,
      heldValue: netQuantity > 0 && avgBuy !== null ? netQuantity * avgBuy : null,
      netProfit,
      margin: netProfit !== null && matchedSales > 0 ? netProfit / matchedSales : null,
    };
  });
}

export function transactionTotals(
  transactions: Transaction[],
  journalFees: TransactionsPageRes['fees'],
  sunkFees: SunkFee[],
  searching: boolean,
): TransactionTotals {
  const sunk = total(sunkFees, f => f.amount);
  const feesByType: TransactionTotals['feesByType'] = searching
    ? [
      { type: 'transaction_tax' as const, amount: total(transactions, t => t.salesTax) },
      {
        type: 'broker_and_structure' as const,
        amount: total(transactions, t => t.brokerFee) + sunk,
      },
    ]
    : (['brokers_fee', 'market_provider_tax', 'transaction_tax'] as const).map(type => ({
      type,
      amount: total(journalFees.filter(f => f.type === type), f => f.amount),
    }));
  return {
    trades: transactions.length,
    sales: total(transactions.filter(t => !t.isBuy), value),
    purchases: total(transactions.filter(t => t.isBuy), value),
    fees: total(feesByType, f => f.amount),
    feesByType,
    feesEstimated: searching,
    netProfit: total(transactions, t => t.profit ?? 0) - sunk,
  };
}
