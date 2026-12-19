import useAxios from 'axios-hooks';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import {
  AdviceTakenRes,
  DailyActionScorecardRes,
  OrderAction,
  ScorecardRowRes,
  ScoredAdviceRes,
} from '@internal/shared';
import { formatIsk, formatMaybe, formatNumber, formatShare } from 'common/format';
import EveIconAndName from 'components/util/EveIconAndName';
import { WorkspaceFill } from 'components/util/WorkspacePage';
import { smallGridSx } from 'components/util/dataGridStyles';
import { SideChip } from 'components/trade/tradeVisuals';
import { formatDays } from './actionText';

const PAGE_SIZE = 100;
const RIGHT = { align: 'right', headerAlign: 'right' } as const;

const ACTION_COLOR: Record<OrderAction, 'primary' | 'error' | 'default'> = {
  reprice: 'primary',
  cancel: 'error',
  hold: 'default',
};

const TAKEN_TEXT: Record<AdviceTakenRes, string> = {
  repriced: 'Repriced',
  cancelled: 'Cancelled',
  filled: 'Filled',
  expired: 'Expired',
  vanished: 'Left the book',
  unchanged: 'Unchanged',
  pending: 'Too soon',
  untracked: 'Not in the book',
};

/** ratio(3, 4) -> "3 / 4 (75.0%)", ratio(0, 0) -> "—" */
function ratio(count: number, known: number): string {
  return known === 0 ? '—' : `${count} / ${known} (${formatShare(count / known)})`;
}

const yesNo = (value: boolean | null) => (value === null ? '—' : value ? 'Yes' : 'No');
const share = (value: number | null) => formatMaybe(value, formatShare);
const reasonLabel = (reason: string) => reason.replace(/_/g, ' ');

function ActionChip({ action }: { action: OrderAction }) {
  return (
    <Chip
      size="small"
      color={ACTION_COLOR[action]}
      label={action[0].toUpperCase() + action.slice(1)}
    />
  );
}

const SUMMARY_COLUMNS: GridColDef<ScorecardRowRes>[] = [
  {
    field: 'action',
    headerName: 'Action',
    width: 90,
    renderCell: ({ row }) => <ActionChip action={row.action} />,
  },
  { field: 'reason', headerName: 'Why', flex: 1, minWidth: 150, valueFormatter: reasonLabel },
  { field: 'advice', headerName: 'Advice', width: 75, ...RIGHT },
  {
    field: 'followed',
    headerName: 'Followed',
    description: 'Advice you took within a day, among those whose outcome is known',
    width: 140,
    ...RIGHT,
    valueGetter: (_value, row) => ratio(row.followed, row.followedKnown),
  },
  {
    field: 'filled7Followed',
    headerName: 'Filled in 7d: followed',
    description: 'Mean share of units filled within 7 days where you took the advice',
    width: 160,
    ...RIGHT,
    valueFormatter: share,
  },
  {
    field: 'filled7Ignored',
    headerName: 'ignored',
    description: 'Mean share of units filled within 7 days where you did not',
    width: 90,
    ...RIGHT,
    valueFormatter: share,
  },
  {
    field: 'onTime',
    headerName: 'Filled in predicted time',
    description: 'Orders fully filled within the days the advice predicted, once those days passed',
    width: 170,
    ...RIGHT,
    valueGetter: (_value, row) => ratio(row.onTime, row.onTimeKnown),
  },
  {
    field: 'priceReached',
    headerName: 'Cancel: price reached',
    description: 'Cancelled-advice orders whose price others traded at within 7 days',
    width: 160,
    ...RIGHT,
    valueGetter: (_value, row) => ratio(row.priceReached, row.priceReachedKnown),
  },
  {
    field: 'medianPredictedDays',
    headerName: 'Median predicted',
    width: 125,
    ...RIGHT,
    valueFormatter: (value: number | null) => (value === null ? '—' : formatDays(value)),
  },
];

const ADVICE_COLUMNS: GridColDef<ScoredAdviceRes>[] = [
  { field: 'day', headerName: 'Day', width: 95 },
  {
    field: 'action',
    headerName: 'Advice',
    width: 90,
    renderCell: ({ row }) => <ActionChip action={row.action} />,
  },
  { field: 'reason', headerName: 'Why', width: 140, valueFormatter: reasonLabel },
  {
    field: 'isBuy',
    headerName: 'Side',
    width: 65,
    renderCell: ({ row }) => <SideChip side={row.isBuy ? 'buy' : 'sell'} />,
  },
  {
    field: 'name',
    headerName: 'Item',
    flex: 1,
    minWidth: 220,
    renderCell: ({ row }) => <EveIconAndName typeId={row.typeId} name={row.name} linkToItem />,
  },
  {
    field: 'price',
    headerName: 'Price',
    width: 200,
    ...RIGHT,
    valueGetter: (_value, row) => (row.newPrice === null
      ? formatNumber(row.price, 2)
      : `${formatNumber(row.price, 2)} → ${formatNumber(row.newPrice, 2)}`),
  },
  {
    field: 'gain',
    headerName: 'Gain',
    width: 85,
    ...RIGHT,
    valueFormatter: (value: number | null) => formatMaybe(value, formatIsk),
  },
  {
    field: 'taken',
    headerName: 'What happened',
    description: 'What the order did within a day of the advice',
    width: 190,
    valueGetter: (_value, row) => (row.takenPrice === null
      ? TAKEN_TEXT[row.taken]
      : `${TAKEN_TEXT[row.taken]} to ${formatNumber(row.takenPrice, 2)}`),
  },
  {
    field: 'followed',
    headerName: 'Followed',
    width: 80,
    valueFormatter: yesNo,
  },
  {
    field: 'predictedDays',
    headerName: 'Predicted',
    description: 'Days to fill predicted for the price the order then had',
    width: 85,
    ...RIGHT,
    valueFormatter: (value: number | null) => (value === null ? '—' : formatDays(value)),
  },
  { field: 'filled1', headerName: '1d', width: 70, ...RIGHT, valueFormatter: share },
  { field: 'filled3', headerName: '3d', width: 70, ...RIGHT, valueFormatter: share },
  { field: 'filled7', headerName: '7d', width: 70, ...RIGHT, valueFormatter: share },
  {
    field: 'daysToFull',
    headerName: 'Full in',
    width: 75,
    ...RIGHT,
    valueFormatter: (value: number | null) => (value === null ? '—' : formatDays(value)),
  },
  { field: 'onTime', headerName: 'On time', width: 75, valueFormatter: yesNo },
  {
    field: 'priceReached',
    headerName: 'Price reached',
    description: 'For a cancel: whether others traded at its price within 7 days',
    width: 105,
    valueFormatter: yesNo,
  },
];

/** Saved advice of the last weeks, against what the orders did afterwards. */
export default function ScorecardView({ search }: { search: string }) {
  const [{ data, error, loading }] = useAxios<DailyActionScorecardRes | null>(
    '/daily_actions/scorecard',
    { useCache: false },
  );
  const advice = (data?.advice ?? [])
    .filter(row => row.name.toLowerCase().includes(search));

  return (
    <>
      {error && <Typography color="error" sx={{ pb: 1 }}>Could not load the scorecard.</Typography>}
      {data && (
        <Typography variant="body2" color="text.secondary" sx={{ pb: 1, flexShrink: 0 }}>
          Advice since {data.from}
          {data.dataUntil && `, book seen until ${new Date(data.dataUntil).toLocaleString()}`}.
          Fill shares count from the advice, or from the reprice that followed it.
        </Typography>
      )}
      <Box sx={{ height: '40%', flexShrink: 0, pb: 1 }}>
        <DataGrid
          autoHeight={false}
          loading={loading}
          rows={data?.summary ?? []}
          getRowId={row => `${row.action}:${row.reason}`}
          columns={SUMMARY_COLUMNS}
          hideFooter
          disableRowSelectionOnClick
          disableColumnMenu
          sx={smallGridSx}
        />
      </Box>
      <WorkspaceFill>
        <DataGrid
          autoHeight={false}
          loading={loading}
          rows={advice}
          getRowId={row => `${row.day}:${row.orderId}:${row.action}`}
          columns={ADVICE_COLUMNS}
          initialState={{ pagination: { paginationModel: { pageSize: PAGE_SIZE } } }}
          pageSizeOptions={[PAGE_SIZE]}
          hideFooter={advice.length <= PAGE_SIZE}
          disableRowSelectionOnClick
          disableColumnMenu
          sx={smallGridSx}
        />
      </WorkspaceFill>
    </>
  );
}
