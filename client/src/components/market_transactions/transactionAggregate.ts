import { TransactionsPageRes, TradeFeeType } from '@internal/shared';
import { groupBy } from 'underscore';

export type Transaction = TransactionsPageRes['transactions'][number];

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
  /** FIFO cost per sold unit that was matched to a purchase in the range. */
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

export function aggregateByItem(transactions: Transaction[]): ItemAggregate[] {
  return Object.values(groupBy(transactions, 'typeId')).map(rows => {
    const buys = rows.filter(t => t.isBuy);
    const sells = rows.filter(t => !t.isBuy);
    const bought = total(buys, t => t.quantity);
    const sold = total(sells, t => t.quantity);
    const buyValue = total(buys, value);
    const sellValue = total(sells, value);
    const avgBuy = bought > 0 ? buyValue / bought : null;
    const netQuantity = bought - sold;
    const costedSales = sells.filter(t => t.profit !== null);
    const netProfit = costedSales.length > 0 ? total(costedSales, t => t.profit ?? 0) : null;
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
      fees: total(rows, t => t.salesTax + t.brokerFee),
      heldValue: netQuantity > 0 && avgBuy !== null ? netQuantity * avgBuy : null,
      netProfit,
      margin: netProfit !== null && matchedSales > 0 ? netProfit / matchedSales : null,
    };
  });
}

export function transactionTotals(
  transactions: Transaction[],
  journalFees: TransactionsPageRes['fees'],
  searching: boolean,
): TransactionTotals {
  const feesByType: TransactionTotals['feesByType'] = searching
    ? [
      { type: 'transaction_tax' as const, amount: total(transactions, t => t.salesTax) },
      { type: 'broker_and_structure' as const, amount: total(transactions, t => t.brokerFee) },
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
    netProfit: total(transactions, t => t.profit ?? 0),
  };
}
