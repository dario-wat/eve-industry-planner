import {
  TradeFlowDayRes,
  TradeFlowRes,
  TradeFlowSideRes,
  TradeFlowWindowRes,
} from '@internal/shared';
import { DAY_MS } from '../../lib/time';

export type FlowRow = {
  day?: string;
  /** The smallest window the row's days fall in. */
  bucket?: number | string;
  type_id: number;
  is_buy: number | boolean;
  units: number | string | null;
  unknown_units: number | string | null;
};

export type FlowWindow = { windowDays: number; daysCovered: number };

// The reconcile rewrites the outcome columns but not closed_*, so unknown is floored per row.
export const FLOW_SELECT =
  'SUM(COALESCE(traded_volume, 0) + filled_volume) AS units, '
  + 'SUM(GREATEST(0, COALESCE(closed_volume, 0) - filled_volume - cancelled_volume)) '
  + 'AS unknown_units';

const emptyFlow = (): TradeFlowRes => ({
  buy: { units: 0, unknownUnits: 0 },
  sell: { units: 0, unknownUnits: 0 },
});

function addRow(flow: TradeFlowRes, row: FlowRow, scale: number): void {
  const side: TradeFlowSideRes = Number(row.is_buy) ? flow.buy : flow.sell;
  side.units += Number(row.units ?? 0) / scale;
  side.unknownUnits += Number(row.unknown_units ?? 0) / scale;
}

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Full UTC days before `today` in the window, from the ledger's `firstDay` on. */
export function flowWindow(windowDays: number, today: number, firstDay: string | null): FlowWindow {
  if (firstDay === null) {
    return { windowDays, daysCovered: 0 };
  }
  const from = Math.max(today - windowDays * DAY_MS, Date.parse(`${firstDay}T00:00:00Z`));
  return { windowDays, daysCovered: Math.max(0, Math.round((today - from) / DAY_MS)) };
}

export function windowStart(windowDays: number, today: number): string {
  return isoDay(today - windowDays * DAY_MS);
}

/**
 * Units per day per type for each window, from rows bucketed by the smallest window their days
 * fall in. A window takes every bucket up to its size. Windows the ledger does not cover, and
 * types without rows, are left out.
 */
export function windowFlows(
  rows: readonly FlowRow[],
  windows: readonly FlowWindow[],
): Map<number, TradeFlowWindowRes[]> {
  const result = new Map<number, TradeFlowWindowRes[]>();
  const covered = windows.filter((window) => window.daysCovered > 0);
  for (const row of rows) {
    const typeId = Number(row.type_id);
    let flows = result.get(typeId);
    if (flows === undefined) {
      flows = covered.map((window) => ({ ...window, ...emptyFlow() }));
      result.set(typeId, flows);
    }
    for (const flow of flows) {
      if (Number(row.bucket) <= flow.windowDays) {
        addRow(flow, row, flow.daysCovered);
      }
    }
  }
  return result;
}

/** One entry per date in `dates`, zeros where a day has no rows. */
export function flowDays(rows: readonly FlowRow[], dates: readonly string[]): TradeFlowDayRes[] {
  const byDate = new Map(dates.map((date) => [date, { date, ...emptyFlow() }]));
  for (const row of rows) {
    const day = row.day === undefined ? undefined : byDate.get(row.day);
    if (day !== undefined) {
      addRow(day, row, 1);
    }
  }
  return [...byDate.values()];
}
