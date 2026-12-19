import { useMemo } from 'react';
import { TransactionsPageRes } from '@internal/shared';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { Theme, useTheme } from '@mui/material/styles';
import type { EChartsCoreOption } from 'echarts/core';
import { eachDayOfInterval, format, startOfDay } from 'date-fns';
import { formatIsk } from 'common/format';
import EChart from 'components/util/EChart';
import ChartPanel from './ChartPanel';
import { FEE_LABELS, SunkFee, Transaction } from './transactionAggregate';

// Same plot box on both charts so a date sits at the same horizontal position.
const GRID = { left: 72, right: 72, top: 36, bottom: 28 };

type Series = {
  name: string;
  color: string;
  data: (number | null)[];
  kind: 'bar' | 'line';
  stack?: string;
};

export default function OverallTransactionCharts(props: {
  transactions: Transaction[];
  journalFees: TransactionsPageRes['fees'];
  sunkFees: SunkFee[];
  searching: boolean;
  startDate: Date | null;
  endDate: Date | null;
}) {
  const theme = useTheme();
  const { transactions, journalFees, sunkFees, searching, startDate, endDate } = props;

  const days = useMemo(
    () => dayKeys(transactions, journalFees, startDate, endDate),
    [transactions, journalFees, startDate, endDate],
  );

  const tradingOption = useMemo(() => {
    const sales = sumByDay(transactions.filter(t => !t.isBuy), t => t.quantity * t.unitPrice);
    const purchases = sumByDay(transactions.filter(t => t.isBuy), t => t.quantity * t.unitPrice);
    const netProfit = sumByDay(
      [
        ...transactions.filter(t => t.profit !== null).map(t => ({ ...t, amount: t.profit ?? 0 })),
        ...sunkFees.map(f => ({ ...f, amount: -f.amount })),
      ],
      row => row.amount,
    );
    return chartOption(theme, days, [
      { name: 'Sales', kind: 'bar', color: theme.palette.success.main, data: valuesFor(days, sales) },
      {
        name: 'Purchases',
        kind: 'bar',
        color: theme.palette.error.main,
        data: valuesFor(days, purchases),
      },
      {
        name: 'Net profit',
        kind: 'line',
        color: theme.palette.text.primary,
        data: valuesFor(days, netProfit),
      },
    ]);
  }, [theme, days, transactions, sunkFees]);

  const feesOption = useMemo(() => {
    const series: Series[] = searching
      ? [
        {
          name: FEE_LABELS.transaction_tax,
          kind: 'bar',
          stack: 'fees',
          color: theme.palette.warning.main,
          data: valuesFor(days, sumByDay(transactions, t => t.salesTax)),
        },
        {
          name: FEE_LABELS.broker_and_structure,
          kind: 'bar',
          stack: 'fees',
          color: theme.palette.error.main,
          data: valuesFor(days, sumByDay(
            [
              ...transactions.map(t => ({ date: t.date, amount: t.brokerFee })),
              ...sunkFees,
            ],
            row => row.amount,
          )),
        },
      ]
      : ([
        ['brokers_fee', theme.palette.error.main],
        ['market_provider_tax', theme.palette.secondary.main],
        ['transaction_tax', theme.palette.warning.main],
      ] as const).map(([type, color]) => ({
        name: FEE_LABELS[type],
        kind: 'bar' as const,
        stack: 'fees',
        color,
        data: valuesFor(days, sumByDay(journalFees.filter(f => f.type === type), f => f.amount)),
      }));
    return chartOption(theme, days, series);
  }, [theme, days, transactions, journalFees, sunkFees, searching]);

  if (days.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        No trades in this date range.
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'stretch', minWidth: 0 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <ChartPanel title="Sales, purchases and net profit">
          <EChart option={tradingOption} height={300} />
        </ChartPanel>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <ChartPanel
          title={searching ? 'Fees and taxes (estimated for matching items)' : 'Fees and taxes'}
        >
          <EChart option={feesOption} height={300} />
        </ChartPanel>
      </Box>
    </Box>
  );
}

function dayKey(date: string | Date): string {
  return format(new Date(date), 'yyyy-MM-dd');
}

function sumByDay<T extends { date: string }>(
  rows: T[],
  amount: (row: T) => number,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) {
    const key = dayKey(row.date);
    sums.set(key, (sums.get(key) ?? 0) + amount(row));
  }
  return sums;
}

function valuesFor(days: string[], sums: Map<string, number>): (number | null)[] {
  return days.map(day => sums.get(day) ?? null);
}

/** Every calendar day of the range; open ends fall back to the data and to today. */
function dayKeys(
  transactions: Transaction[],
  fees: TransactionsPageRes['fees'],
  startDate: Date | null,
  endDate: Date | null,
): string[] {
  if (transactions.length === 0) {
    return [];
  }
  let start = startDate;
  if (start === null) {
    const earliest = [...transactions, ...fees].reduce(
      (min, row) => (row.date < min ? row.date : min),
      transactions[0].date,
    );
    start = startOfDay(new Date(earliest));
  }
  const end = endDate ?? startOfDay(new Date());
  return start > end ? [] : eachDayOfInterval({ start, end }).map(dayKey);
}

function chartOption(theme: Theme, days: string[], series: Series[]): EChartsCoreOption {
  const text = theme.palette.text.primary;
  const muted = theme.palette.text.secondary;
  const divider = theme.palette.divider;
  return {
    animation: false,
    textStyle: { fontFamily: theme.typography.fontFamily ?? 'sans-serif', color: muted },
    grid: GRID,
    legend: {
      top: 0,
      left: 'center',
      data: series.map(item => item.name),
      itemWidth: 14,
      itemHeight: 8,
      itemGap: 8,
      textStyle: { color: text, fontSize: 11 },
    },
    tooltip: {
      trigger: 'axis',
      backgroundColor: theme.palette.background.paper,
      borderColor: divider,
      textStyle: { color: text, fontSize: 12 },
      formatter: (params: unknown) => tooltip(params),
    },
    xAxis: {
      type: 'category',
      data: days,
      axisLabel: { hideOverlap: true, color: muted },
      axisLine: { lineStyle: { color: divider } },
      axisTick: { lineStyle: { color: divider } },
    },
    yAxis: [
      {
        type: 'value',
        axisLabel: { color: muted, formatter: (value: number) => formatIsk(value) },
        splitLine: { lineStyle: { color: divider } },
      },
      ...(series.some(item => item.kind === 'line')
        ? [{
          type: 'value',
          position: 'right',
          axisLabel: { color: muted, formatter: (value: number) => formatIsk(value) },
          splitLine: { show: false },
        }]
        : []),
    ],
    series: series.map(item => (item.kind === 'line'
      ? {
        type: 'line' as const,
        name: item.name,
        data: item.data,
        yAxisIndex: 1,
        connectNulls: true,
        symbolSize: 5,
        itemStyle: { color: item.color },
        lineStyle: { color: item.color, width: 2 },
        z: 3,
      }
      : {
        type: 'bar' as const,
        name: item.name,
        stack: item.stack,
        data: item.data,
        itemStyle: { color: item.color },
      })),
  };
}

function tooltip(params: unknown): string {
  const items = (Array.isArray(params) ? params : [params]) as {
    seriesName?: string;
    marker?: string;
    value?: number | string | null;
    axisValueLabel?: string;
  }[];
  const rows = items.flatMap(item => {
    const value = typeof item.value === 'number' ? item.value : Number(item.value);
    if (item.seriesName == null || item.value == null || !Number.isFinite(value)) {
      return [];
    }
    return [`${item.marker ?? ''}${item.seriesName}: ${formatIsk(value)}`];
  });
  return [items[0]?.axisValueLabel ?? '', ...rows].join('<br/>');
}
