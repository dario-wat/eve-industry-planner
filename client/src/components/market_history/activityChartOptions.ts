import { Theme } from '@mui/material/styles';
import type { EChartsCoreOption } from 'echarts/core';
import { format } from 'date-fns';
import {
  ActivitySideCounts,
  BookSide,
  TopTenureRes,
  TradeActivityDayRes,
  TradeFlowDayRes,
} from '@internal/shared';
import { formatNumber, formatNumberScale } from 'common/format';
import { sideColor } from 'components/trade/tradeVisuals';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function heatmapOption(theme: Theme, cells: number[][], side: BookSide): EChartsCoreOption {
  const muted = theme.palette.text.secondary;
  const max = Math.max(1, ...cells.flat());
  const hour = (h: number) => String(h).padStart(2, '0');
  return {
    animation: false,
    grid: { left: 34, right: 8, top: 4, bottom: 22 },
    tooltip: {
      backgroundColor: theme.palette.background.paper,
      borderColor: theme.palette.divider,
      textStyle: { color: theme.palette.text.primary, fontSize: 12 },
      formatter: (params: { value: [number, number, number] }) => {
        const [h, day, count] = params.value;
        return `${WEEKDAYS[day]} ${hour(h)}:00–${hour(h + 1)}:00 UTC<br/>`
          + `${formatNumber(count)} undercut${count === 1 ? '' : 's'}`;
      },
    },
    xAxis: {
      type: 'category',
      data: Array.from({ length: 24 }, (_, h) => hour(h)),
      axisLabel: { color: muted, fontSize: 10, interval: 2 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'category',
      data: WEEKDAYS,
      inverse: true,
      axisLabel: { color: muted, fontSize: 10 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    visualMap: {
      show: false,
      min: 0,
      max,
      inRange: { color: [theme.palette.action.hover, sideColor(theme, side)] },
    },
    series: [{
      type: 'heatmap',
      data: cells.flatMap((hours, day) => hours.map((count, h) => [h, day, count])),
      itemStyle: { borderColor: theme.palette.background.paper, borderWidth: 1 },
      emphasis: { disabled: true },
    }],
  };
}

const TENURE_BUCKETS: { label: string; maxMinutes: number }[] = [
  { label: '<15m', maxMinutes: 15 },
  { label: '15m–1h', maxMinutes: 60 },
  { label: '1–4h', maxMinutes: 240 },
  { label: '4–12h', maxMinutes: 720 },
  { label: '12–24h', maxMinutes: 1440 },
  { label: '>1d', maxMinutes: Infinity },
];

export function tenureOption(theme: Theme, tenures: TopTenureRes[], side: BookSide): EChartsCoreOption {
  const muted = theme.palette.text.secondary;
  const divider = theme.palette.divider;
  const counts = (beaten: boolean) => TENURE_BUCKETS.map((bucket, index) => {
    const min = index === 0 ? 0 : TENURE_BUCKETS[index - 1].maxMinutes;
    return tenures.filter((t) =>
      t.beaten === beaten && t.minutes >= min && t.minutes < bucket.maxMinutes).length;
  });
  const series = (name: string, color: string, data: number[]) => ({
    name,
    type: 'bar',
    stack: 'tenure',
    data,
    itemStyle: { color },
    emphasis: { disabled: true },
  });
  return {
    animation: false,
    grid: { left: 40, right: 8, top: 28, bottom: 22 },
    legend: {
      top: 0,
      itemWidth: 14,
      itemHeight: 8,
      textStyle: { color: theme.palette.text.primary, fontSize: 11 },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: theme.palette.background.paper,
      borderColor: divider,
      textStyle: { color: theme.palette.text.primary, fontSize: 12 },
    },
    xAxis: {
      type: 'category',
      data: TENURE_BUCKETS.map((bucket) => bucket.label),
      axisLabel: { color: muted, fontSize: 11 },
      axisLine: { lineStyle: { color: divider } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: muted, fontSize: 11 },
      splitLine: { lineStyle: { color: divider, opacity: 0.6 } },
    },
    series: [
      series('Undercut', sideColor(theme, side), counts(true)),
      series('Left the top', theme.palette.text.disabled, counts(false)),
    ],
  };
}

export function dailyOption(theme: Theme, days: TradeActivityDayRes[], side: BookSide): EChartsCoreOption {
  const muted = theme.palette.text.secondary;
  const divider = theme.palette.divider;
  const isDark = theme.palette.mode === 'dark';
  const repricesColor = isDark ? '#9b7be6' : '#5e35b1';
  const newOrdersColor = isDark ? '#c4951c' : '#b07d00';
  const series = (name: string, color: string, pick: (counts: ActivitySideCounts) => number) => ({
    name,
    type: 'bar',
    data: days.map(day => pick(day[side])),
    itemStyle: { color, borderRadius: [2, 2, 0, 0] },
    barGap: '10%',
    emphasis: { disabled: true },
  });
  return {
    animation: false,
    grid: { left: 40, right: 8, top: 28, bottom: 22 },
    legend: {
      top: 0,
      itemWidth: 14,
      itemHeight: 8,
      textStyle: { color: theme.palette.text.primary, fontSize: 11 },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: theme.palette.background.paper,
      borderColor: divider,
      textStyle: { color: theme.palette.text.primary, fontSize: 12 },
    },
    xAxis: {
      type: 'category',
      data: days.map(day => format(new Date(`${day.date}T00:00:00Z`), 'd MMM')),
      axisLabel: { color: muted, fontSize: 11, hideOverlap: true },
      axisLine: { lineStyle: { color: divider } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: muted, fontSize: 11 },
      splitLine: { lineStyle: { color: divider, opacity: 0.6 } },
    },
    series: [
      series('Reprices', repricesColor, counts => counts.repriced),
      series('New orders', newOrdersColor, counts => counts.appeared),
    ],
  };
}

export function flowOption(theme: Theme, days: TradeFlowDayRes[]): EChartsCoreOption {
  const muted = theme.palette.text.secondary;
  const divider = theme.palette.divider;
  const series = (
    name: string,
    side: BookSide,
    unknown: boolean,
  ) => ({
    name,
    type: 'bar',
    stack: side,
    data: days.map((day) => (unknown ? day[side].unknownUnits : day[side].units)),
    itemStyle: {
      color: sideColor(theme, side),
      opacity: unknown ? 0.35 : 1,
      borderRadius: unknown ? [2, 2, 0, 0] : 0,
    },
    barGap: '10%',
    emphasis: { disabled: true },
  });
  return {
    animation: false,
    grid: { left: 48, right: 8, top: 28, bottom: 22 },
    legend: {
      top: 0,
      itemWidth: 14,
      itemHeight: 8,
      textStyle: { color: theme.palette.text.primary, fontSize: 11 },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: theme.palette.background.paper,
      borderColor: divider,
      textStyle: { color: theme.palette.text.primary, fontSize: 12 },
      valueFormatter: (value: number) => formatNumber(value),
    },
    xAxis: {
      type: 'category',
      data: days.map((day) => format(new Date(`${day.date}T00:00:00Z`), 'd MMM')),
      axisLabel: { color: muted, fontSize: 11, hideOverlap: true },
      axisLine: { lineStyle: { color: divider } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: muted, fontSize: 11, formatter: formatNumberScale },
      splitLine: { lineStyle: { color: divider, opacity: 0.6 } },
    },
    series: [
      series('Sold into buy orders', 'buy', false),
      series('Buy side, not judged', 'buy', true),
      series('Bought from sell orders', 'sell', false),
      series('Sell side, not judged', 'sell', true),
    ],
  };
}
