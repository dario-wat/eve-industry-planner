import { useEffect, useMemo, useState } from 'react';
import useAxios from 'axios-hooks';
import { formatDistanceToNowStrict } from 'date-fns';
import { Alert, Box, MenuItem, TextField, Typography } from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { CharacterFeeRatesRes, TradeFeeRatesRes, TradeScanRes } from '@internal/shared';
import {
  formatIsk,
  formatNumber,
  formatNumberScale,
  formatShare,
} from 'common/format';
import { WorkspaceFill } from 'components/util/WorkspacePage';
import { PanelLoading, profitColor } from 'components/market_history/tradeVisuals';
import { ScanRow, parseFloor, parseIskMillions, parsePercent } from './marketHistoryScan';
import { ItemCell } from './scanCells';
import { TradeRow, filterTradeRows, tradeRows } from './tradeScan';

const DEFAULT_VOLUME_SHARE_TEXT = '10';
const DEFAULT_MIN_UNITS_TEXT = '1';

export type TradeScanState = {
  feeData: TradeFeeRatesRes | null | undefined;
  scan: TradeScanRes | null | undefined;
  failed: boolean;
  character: CharacterFeeRatesRes | undefined;
  setPickedCharacterId: (characterId: number) => void;
  volumeShareText: string;
  setVolumeShareText: (text: string) => void;
  minMarginText: string;
  setMinMarginText: (text: string) => void;
  minProfitText: string;
  setMinProfitText: (text: string) => void;
  minUnitsText: string;
  setMinUnitsText: (text: string) => void;
  feesKnown: boolean;
  volumeShareValid: boolean;
  /** Candidates priced as trades, after the trade filters. */
  rows: TradeRow[];
};

/**
 * Trade inputs and data for the screener's Trade tab. Nothing is fetched until the tab is first
 * opened. The scan holds only candidates, so `windowRows` needs no liquidity filters.
 */
export function useTradeScan(active: boolean, windowRows: ScanRow[]): TradeScanState {
  const [fees, fetchFees] = useAxios<TradeFeeRatesRes | null>('/trade_fee_rates', { manual: true });
  const [scanState, fetchScan] = useAxios<TradeScanRes | null>('/trade_scan', { manual: true });
  const [requested, setRequested] = useState(false);
  const [pickedCharacterId, setPickedCharacterId] = useState<number | null>(null);
  const [volumeShareText, setVolumeShareText] = useState(DEFAULT_VOLUME_SHARE_TEXT);
  const [minMarginText, setMinMarginText] = useState('');
  const [minProfitText, setMinProfitText] = useState('');
  const [minUnitsText, setMinUnitsText] = useState(DEFAULT_MIN_UNITS_TEXT);

  useEffect(() => {
    if (active && !requested) {
      setRequested(true);
      // Errors land in the hook state.
      fetchFees().catch(() => undefined);
      fetchScan().catch(() => undefined);
    }
  }, [active, requested, fetchFees, fetchScan]);

  const feeData = fees.data;
  const scan = scanState.data;
  const characters = feeData?.characters ?? [];
  const character = characters.find((c) => c.characterId === pickedCharacterId) ?? characters[0];
  const buyRates = character?.error === null ? character.buyRates : null;
  const sellRates = character?.error === null ? character.sellRates : null;
  const volumeShare = parsePercent(volumeShareText);

  const allRows = useMemo(
    () => (scan == null || buyRates == null || sellRates == null || volumeShare == null
      ? []
      : tradeRows(windowRows, scan, { buyRates, sellRates, volumeShare })),
    [windowRows, scan, buyRates, sellRates, volumeShare],
  );
  const rows = useMemo(
    () => filterTradeRows(allRows, {
      minMargin: parsePercent(minMarginText),
      minProfitPerDay: parseIskMillions(minProfitText),
      minUnitsPerDay: parseFloor(minUnitsText),
    }),
    [allRows, minMarginText, minProfitText, minUnitsText],
  );

  return {
    feeData,
    scan,
    failed: fees.error != null || scanState.error != null,
    character,
    setPickedCharacterId,
    volumeShareText,
    setVolumeShareText,
    minMarginText,
    setMinMarginText,
    minProfitText,
    setMinProfitText,
    minUnitsText,
    setMinUnitsText,
    feesKnown: buyRates != null && sellRates != null,
    volumeShareValid: volumeShare != null,
    rows,
  };
}

/** The Trade tab's own inputs, in a row under the page's filters. */
export function TradeScanControls({ state }: { state: TradeScanState }) {
  const characters = state.feeData?.characters ?? [];
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0, pb: 1 }}>
      {characters.length > 1 && state.character !== undefined && (
        <TextField
          select
          label="Fees of"
          value={state.character.characterId}
          onChange={(event) => state.setPickedCharacterId(Number(event.target.value))}
          sx={{ width: 200 }}
        >
          {characters.map((c) => (
            <MenuItem key={c.characterId} value={c.characterId}>{c.characterName}</MenuItem>
          ))}
        </TextField>
      )}
      <TextField
        label="Volume share %"
        value={state.volumeShareText}
        onChange={(event) => state.setVolumeShareText(event.target.value)}
        sx={{ width: 140 }}
      />
      <TextField
        label="Min margin %"
        value={state.minMarginText}
        onChange={(event) => state.setMinMarginText(event.target.value)}
        sx={{ width: 130 }}
      />
      <TextField
        label="Min M profit/day"
        value={state.minProfitText}
        onChange={(event) => state.setMinProfitText(event.target.value)}
        sx={{ width: 150 }}
      />
      <TextField
        label="Min units/day"
        value={state.minUnitsText}
        onChange={(event) => state.setMinUnitsText(event.target.value)}
        sx={{ width: 120 }}
      />
    </Box>
  );
}

/** Stations, book age, and row count, in place of the screener's own summary. */
export function TradeScanSummary({ state }: { state: TradeScanState }) {
  const { feeData, scan, rows } = state;
  if (feeData == null || scan == null) {
    return null;
  }
  return (
    <Typography variant="body2" color="text.secondary">
      Buy at {feeData.buyLocation.name ?? feeData.buyLocation.locationId}
      {' · '}Sell at {feeData.sellLocation.name ?? feeData.sellLocation.locationId}
      {scan.observedAt != null
        && ` · book ${formatDistanceToNowStrict(new Date(scan.observedAt), { addSuffix: true })}`}
      {` · ${formatNumber(rows.length)} of ${formatNumber(scan.items.length)} candidates`}
    </Typography>
  );
}

const columns: GridColDef<TradeRow>[] = [
  {
    field: 'name',
    headerName: 'Item',
    flex: 1.4,
    minWidth: 220,
    renderCell: (params) => (
      <ItemCell typeId={params.row.typeId} categoryId={params.row.categoryId} name={params.row.name} />
    ),
  },
  iskColumn('buyPrice', 'Buy price', 'Best buy order a seller at the sell station can fill, '
    + 'raised to the usual daily low if it is below it.'),
  iskColumn('sellPrice', 'Sell price', 'Best sell order at the sell station, lowered to the usual '
    + 'daily high if it is above it.'),
  profitColumn('margin', 'Margin', formatShare, 'Net profit over sell value at the prices above, '
    + 'after both broker fees and sales tax.'),
  profitColumn('roi', 'ROI', formatShare, 'Net profit over capital.'),
  profitColumn('profitPerUnit', 'Profit/unit', formatIsk),
  profitColumn('profitPerDay', 'Est. profit/day', formatIsk, 'Profit per unit times units per day.'),
  numberColumn('unitsPerDay', 'Units/day', formatUnits,
    'The volume share of median units traded per day.'),
  numberColumn('bookSpread', 'Book spread', formatShare,
    'Gap between the best buy and sell order now, over the sell price.'),
  numberColumn('historySpread', 'Usual spread', formatShare,
    'Gap between the median daily low and high trade price in the window picked above.'),
  iskColumn('medianIsk', 'Median ISK/day', 'In the window picked above.'),
  {
    field: 'relists',
    headerName: 'Relists',
    minWidth: 100,
    align: 'right',
    headerAlign: 'right',
    description: 'Buy / sell: reprices one side can take before the trade stops breaking even, '
      + 'if the other side is never repriced. Sorted by the smaller of the two.',
    valueGetter: (_value, row) => Math.min(row.maxBuyRelists ?? 0, row.maxSellRelists ?? 0),
    renderCell: (params) => (
      <Box component="span" sx={{ color: params.value === 0 ? 'error.main' : undefined }}>
        {`${relists(params.row.maxBuyRelists)} / ${relists(params.row.maxSellRelists)}`}
      </Box>
    ),
  },
  numberColumn('buyOrders', 'Buy orders', formatCount, 'Buy orders competing at the sell station.'),
  numberColumn('sellOrders', 'Sell orders', formatCount, 'Sell orders at the sell station.'),
  numberColumn('buyDepth', 'Buy depth 1%', formatNumberScale,
    'Units on buy orders within 1% of the best buy price.'),
  numberColumn('sellDepth', 'Sell depth 1%', formatNumberScale,
    'Units on sell orders within 1% of the best sell price.'),
];

/**
 * A buy order at the buy station and a sell order at the sell station (both set in Settings) for
 * every candidate, at the prices to compete with in the stored book, with the character's fees.
 */
export default function TradeScanTab(props: {
  state: TradeScanState;
  onOpen: (typeId: number) => void;
}) {
  const { feeData, scan, failed, character } = props.state;
  if (failed) {
    return <Alert severity="error" sx={{ mt: 1 }}>Could not load the trade scan.</Alert>;
  }
  if (feeData === undefined || scan === undefined) {
    return <PanelLoading />;
  }
  if (feeData === null || scan === null) {
    return null;
  }
  if (character === undefined) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
        Pick a logged-in character in the character selector.
      </Typography>
    );
  }

  const warning = character.error !== null
    ? `No fee rates for ${character.characterName}: ${character.error}`
    : !props.state.feesKnown
      ? 'Fees are unknown at one of the stations.'
      : !props.state.volumeShareValid
        ? 'Enter a volume share.'
        : null;

  return (
    <>
      {warning !== null && <Alert severity="warning" sx={{ mt: 1 }}>{warning}</Alert>}
      <WorkspaceFill>
        <DataGrid
          rows={props.state.rows}
          columns={columns}
          getRowId={(row) => row.typeId}
          autoHeight={false}
          density="compact"
          disableRowSelectionOnClick
          disableColumnMenu
          pageSizeOptions={[25, 50, 100]}
          initialState={{
            pagination: { paginationModel: { pageSize: 100, page: 0 } },
            sorting: { sortModel: [{ field: 'profitPerDay', sort: 'desc' }] },
          }}
          onRowClick={(params) => props.onOpen(params.row.typeId)}
          sx={{ '& .MuiDataGrid-row': { cursor: 'pointer' } }}
        />
      </WorkspaceFill>
    </>
  );
}

function relists(count: number | null): string {
  return count === null ? '—' : formatNumber(count);
}

function formatUnits(value: number): string {
  return value < 10 ? value.toFixed(value < 1 ? 2 : 1) : formatNumberScale(value);
}

function formatCount(value: number): string {
  return formatNumber(value);
}

function numberColumn(
  field: keyof TradeRow,
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
): GridColDef<TradeRow> {
  return {
    field,
    headerName,
    minWidth: 110,
    align: 'right',
    headerAlign: 'right',
    description,
    renderCell: (params) => {
      const value = params.row[field];
      return typeof value === 'number' ? formatValue(value) : '—';
    },
  };
}

function iskColumn(field: keyof TradeRow, headerName: string, description?: string) {
  return { ...numberColumn(field, headerName, formatIsk, description), minWidth: 120 };
}

function profitColumn(
  field: 'margin' | 'roi' | 'profitPerUnit' | 'profitPerDay',
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
): GridColDef<TradeRow> {
  return {
    ...numberColumn(field, headerName, formatValue, description),
    minWidth: field === 'profitPerDay' ? 130 : 100,
    renderCell: (params) => (
      <Box component="span" sx={{ color: profitColor(params.row[field]) }}>
        {formatValue(params.row[field])}
      </Box>
    ),
  };
}
