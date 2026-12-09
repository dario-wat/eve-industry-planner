import useAxios from 'axios-hooks';
import { useMemo, useState } from 'react';
import { differenceInCalendarDays } from 'date-fns';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { HoldingRes, HoldingsRes } from '@internal/shared';
import { formatIsk, formatMaybe, formatNumber, formatShare } from 'common/format';
import EveIconAndName from 'components/util/EveIconAndName';
import Stat from 'components/util/Stat';
import { WorkspaceFill, WorkspaceSpinner } from 'components/util/WorkspacePage';
import { smallGridSx } from 'components/util/dataGridStyles';
import { profitColor } from 'components/trade/tradeVisuals';

const AGE_LABELS = ['Under 7 days', '7–30 days', '30–90 days', 'Over 90 days'];

type HoldingRow = HoldingRes & {
  avgCost: number | null;
  value: number | null;
  unrealized: number | null;
  ageDays: number | null;
  /** Share of cost bought over 30 days ago. */
  oldShare: number | null;
};

function holdingRow(holding: HoldingRes, now: Date): HoldingRow {
  const value = holding.jitaSell === null ? null : holding.units * holding.jitaSell;
  const old = holding.costByAge[2] + holding.costByAge[3];
  return {
    ...holding,
    avgCost: holding.units > 0 ? holding.cost / holding.units : null,
    value,
    unrealized: value === null ? null : value - holding.cost,
    ageDays: holding.oldestDate === null
      ? null
      : differenceInCalendarDays(now, new Date(holding.oldestDate)),
    oldShare: holding.cost > 0 ? old / holding.cost : null,
  };
}

function numberColumn(
  field: keyof HoldingRow,
  headerName: string,
  format: (value: number) => string,
  options: { width?: number; description?: string; signed?: boolean } = {},
): GridColDef<HoldingRow> {
  return {
    field,
    headerName,
    description: options.description,
    type: 'number',
    width: options.width ?? 95,
    valueFormatter: (value: number | null) => formatMaybe(value, format),
    renderCell: options.signed
      ? params => (
        <Box
          component="span"
          sx={{
            fontWeight: 'bold',
            color: params.value == null ? undefined : profitColor(params.value),
          }}
        >
          {params.formattedValue}
        </Box>
      )
      : undefined,
  };
}

const formatUnits = (value: number) => formatNumber(value);

const columns: GridColDef<HoldingRow>[] = [
  {
    field: 'name',
    headerName: 'Item',
    flex: 1,
    minWidth: 220,
    renderCell: params =>
      <EveIconAndName
        typeId={params.row.typeId}
        categoryId={params.row.categoryId}
        name={params.row.name}
        linkToItem
      />,
  },
  numberColumn('units', 'Held', formatUnits, {
    width: 85,
    description: 'Units you hold that the wallet record has a purchase for: personal assets plus '
      + 'open sell orders, up to the units bought and never sold.',
  }),
  numberColumn('avgCost', 'Avg cost', formatIsk, {
    description: 'What a held unit cost, with buy fees. The newest purchases count as the held '
      + 'ones, since sales use up the oldest first.',
  }),
  numberColumn('cost', 'Cost', formatIsk, { description: 'What the held units cost, with buy fees.' }),
  numberColumn('jitaSell', 'Jita sell', formatIsk, {
    description: 'Best sell order at Jita 4-4 in the stored order book.',
  }),
  numberColumn('value', 'Value', formatIsk, {
    description: 'Held units at the best Jita 4-4 sell price.',
  }),
  numberColumn('unrealized', 'Unrealized', formatIsk, {
    width: 100,
    signed: true,
    description: 'Value minus cost, before the fees and tax of selling.',
  }),
  numberColumn('ageDays', 'Oldest', value => `${formatNumber(value)}d`, {
    width: 75,
    description: 'Days since the oldest held unit was bought.',
  }),
  numberColumn('oldShare', 'Over 30d', formatShare, {
    width: 80,
    description: 'Share of the cost bought over 30 days ago: stock that is not moving.',
  }),
  numberColumn('missingUnits', 'Not found', formatUnits, {
    width: 85,
    description: 'Units bought and never sold that are not in your assets or sell orders: used, '
      + 'contracted, moved off the account, or lost. They are left out of the cost above, but '
      + 'later sales of the item are still matched to them first, so its profit may be off.',
  }),
  numberColumn('missingCost', 'Not found cost', formatIsk, {
    width: 105,
    description: 'What the units not found cost.',
  }),
];

/** Unsold purchases against what the characters hold now. Not limited by the date range. */
export default function HoldingsPanel({ search }: { search: string }) {
  const [{ data, error }] = useAxios<HoldingsRes | null>('/holdings');
  const [showGone, setShowGone] = useState(false);

  const rows = useMemo(() => {
    const now = new Date();
    return (data?.holdings ?? [])
      .filter(holding => search === '' || holding.name.toLowerCase().includes(search))
      .map(holding => holdingRow(holding, now));
  }, [data, search]);
  const shown = useMemo(
    () => (showGone ? rows : rows.filter(row => row.units > 0)),
    [rows, showGone],
  );

  if (error) {
    return <Typography color="error">Could not load holdings.</Typography>;
  }
  if (data === undefined) {
    return <WorkspaceSpinner />;
  }
  if (data === null) {
    return <Typography color="text.secondary">Log in to see holdings.</Typography>;
  }

  const sum = (pick: (row: HoldingRow) => number | null) =>
    rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
  const cost = sum(row => row.cost);
  const valued = rows.filter(row => row.value !== null);
  const value = valued.reduce((total, row) => total + row.value!, 0);
  const unrealized = sum(row => row.unrealized);
  const ageCosts = AGE_LABELS.map((_, i) => sum(row => row.costByAge[i]));

  return (
    <>
      {data.failedCharacters.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1, flexShrink: 0 }}>
          Could not read assets or orders for {data.failedCharacters.join(', ')}, so every unsold
          purchase counts as held.
        </Alert>
      )}
      <Box
        sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center', pb: 1, flexShrink: 0 }}
      >
        <Stat label="Held at cost" value={formatIsk(cost)} />
        <Stat
          label="Value at Jita sell"
          value={formatIsk(value)}
          tooltip={valued.length < rows.length
            ? `${formatNumber(rows.length - valued.length)} items have no Jita sell order and are `
              + 'left out.'
            : undefined}
        />
        <Stat
          label="Unrealized"
          value={formatIsk(unrealized)}
          color={profitColor(unrealized)}
          tooltip="Value minus cost, before the fees and tax of selling."
        />
        <Stat
          label="Bought over 30 days ago"
          value={cost > 0 ? formatShare((ageCosts[2] + ageCosts[3]) / cost) : '—'}
          tooltip={<>
            {AGE_LABELS.map((label, i) => (
              <div key={label}>{label}: {formatIsk(ageCosts[i])}</div>
            ))}
          </>}
        />
        <Stat
          label="Not found"
          value={formatIsk(sum(row => row.missingCost))}
          tooltip={'Cost of units bought and never sold that are not in your assets or sell '
            + 'orders. Show items no longer held to see them.'}
        />
        <FormControlLabel
          control={<Switch size="small" checked={showGone} onChange={(_, on) => setShowGone(on)} />}
          label="Show items no longer held"
        />
      </Box>
      <WorkspaceFill>
        <DataGrid
          rows={shown}
          columns={columns}
          getRowId={row => row.typeId}
          autoHeight={false}
          initialState={{ sorting: { sortModel: [{ field: 'cost', sort: 'desc' }] } }}
          density="compact"
          disableRowSelectionOnClick
          disableColumnMenu
          sx={smallGridSx}
        />
      </WorkspaceFill>
    </>
  );
}
