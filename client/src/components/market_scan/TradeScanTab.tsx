import { useEffect, useMemo, useState } from 'react';
import useAxios from 'axios-hooks';
import { formatDistanceToNowStrict } from 'date-fns';
import {
  Alert,
  Box,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import {
  BookSide,
  CharacterFeeRatesRes,
  TradeFeeRatesRes,
  TradeScanRes,
} from '@internal/shared';
import {
  formatIsk,
  formatNumber,
  formatNumberScale,
  formatShare,
} from 'common/format';
import { WorkspaceFill } from 'components/util/WorkspacePage';
import { PanelLoading, profitColor, sideColor } from 'components/market_history/tradeVisuals';
import { ScanRow, parseFloor, parseIskMillions, parsePercent } from './marketHistoryScan';
import { ItemCell } from './scanCells';
import { TradeRow, filterTradeRows, tradeRows } from './tradeScan';
import { smallGridSx } from 'components/util/dataGridStyles';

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

/** The book spread counts as out of line when it is this many times the usual spread. */
const WIDE_SPREAD_FACTOR = 1.5;

const columns: GridColDef<TradeRow>[] = [
  {
    field: 'name',
    headerName: 'Item',
    description: 'Candidates with orders on both sides at the sell station. Click a row to open '
      + 'the item.',
    flex: 2,
    minWidth: 200,
    renderCell: (params) => (
      <ItemCell typeId={params.row.typeId} categoryId={params.row.categoryId} name={params.row.name} />
    ),
  },
  pairColumn({
    field: 'prices',
    headerName: 'Price',
    minWidth: 130,
    description: 'Best buy order a seller at the sell station can fill, raised to the usual daily '
      + 'low if below it / best sell order there, lowered to the usual daily high if above it. '
      + 'Underlined where the book price was moved; hover for the book price. Sorted by sell.',
    sortValue: (row) => row.sellPrice,
    buy: (row) => ({
      text: formatIsk(row.buyPrice),
      note: row.buyPrice !== row.bookBuy ? `Book: ${formatIsk(row.bookBuy)}` : undefined,
    }),
    sell: (row) => ({
      text: formatIsk(row.sellPrice),
      note: row.sellPrice !== row.bookSell ? `Book: ${formatIsk(row.bookSell)}` : undefined,
    }),
  }),
  profitColumn('margin', 'Margin', formatShare, 'Net profit over sell value at these prices, after '
    + 'both broker fees and sales tax.'),
  profitColumn('profitPerUnit', 'Profit/unit', formatIsk, 'Net profit on one unit bought and sold '
    + 'at these prices, after fees.'),
  profitColumn('profitPerDay', 'Profit/day', formatIsk, 'Profit per unit times units per day.'),
  numberColumn('unitsPerDay', 'Units/day', formatUnits,
    'The volume share of median units traded per day.'),
  numberColumn('medianIsk', 'Median ISK/day', formatIsk, 'Median ISK traded per day in The '
    + 'Forge in the window picked above; days with no trades count as zero.'),
  {
    field: 'spreads',
    headerName: 'Spread',
    flex: 1.2,
    minWidth: 110,
    align: 'right',
    headerAlign: 'right',
    description: 'Now / usual: gap between the best buy and sell order now, and between the median '
      + 'daily low and high in the window picked above, over the sell price. Amber where the book '
      + `is over ${WIDE_SPREAD_FACTOR} times as wide as usual. Sorted by now.`,
    valueGetter: (_value, row) => row.bookSpread,
    renderCell: (params) => {
      const { bookSpread, historySpread } = params.row;
      const wide = historySpread !== null && bookSpread > historySpread * WIDE_SPREAD_FACTOR;
      return (
        <span>
          <Box component="span" sx={{ color: wide ? 'warning.main' : undefined }}>
            {formatShare(bookSpread)}
          </Box>
          <Box component="span" sx={{ color: 'text.secondary' }}>
            {` / ${historySpread === null ? '—' : formatShare(historySpread)}`}
          </Box>
        </span>
      );
    },
  },
  pairColumn({
    field: 'relists',
    headerName: 'Relists',
    minWidth: 90,
    description: 'Buy / sell: how many times you can reprice that order (each reprice costs a '
      + 'fee) before the trade stops breaking even, if the other side never moves.'
      + '\n\nGood: 5 or more. You can keep fighting for the top spot.'
      + '\n\nBad: 0–2 (red at 0). One or two undercuts eat the whole profit.'
      + '\n\nSorted by the smaller of the two.',
    sortValue: (row) => Math.min(row.maxBuyRelists ?? 0, row.maxSellRelists ?? 0),
    buy: (row) => ({ text: relists(row.maxBuyRelists), bad: row.maxBuyRelists === 0 }),
    sell: (row) => ({ text: relists(row.maxSellRelists), bad: row.maxSellRelists === 0 }),
  }),
  pairColumn({
    field: 'orders',
    headerName: 'Orders',
    minWidth: 90,
    description: 'Buy / sell: orders you compete with. Buy orders a seller at the sell station '
      + 'can fill; sell orders at the sell station.'
      + '\n\nGood: a handful. You stay on top longer between reprices.'
      + '\n\nBad: dozens. Expect to be outbid often and to use up your relists.'
      + '\n\nSorted by the larger of the two.',
    sortValue: (row) => Math.max(row.buyOrders, row.sellOrders),
    buy: (row) => ({ text: formatNumber(row.buyOrders) }),
    sell: (row) => ({ text: formatNumber(row.sellOrders) }),
  }),
  pairColumn({
    field: 'depth',
    headerName: 'Depth 1%',
    minWidth: 110,
    description: 'Buy / sell: units on orders within 1% of the best price. Compare it with '
      + 'Units/day.'
      + '\n\nGood: about a day of volume or less. Your order fills soon once it is on top.'
      + '\n\nBad: many days of volume. A crowded top: you get undercut often and wait long '
      + 'to fill whenever you are not first.'
      + '\n\nSorted by the smaller of the two.',
    sortValue: (row) => Math.min(row.buyDepth, row.sellDepth),
    buy: (row) => ({ text: formatNumberScale(row.buyDepth) }),
    sell: (row) => ({ text: formatNumberScale(row.sellDepth) }),
  }),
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
          sx={{ ...smallGridSx, '& .MuiDataGrid-row': { cursor: 'pointer' } }}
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

function numberColumn(
  field: keyof TradeRow,
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
): GridColDef<TradeRow> {
  return {
    field,
    headerName,
    flex: 1,
    minWidth: 90,
    align: 'right',
    headerAlign: 'right',
    description,
    renderCell: (params) => {
      const value = params.row[field];
      return typeof value === 'number' ? formatValue(value) : '—';
    },
  };
}

type PairPart = { text: string; bad?: boolean; note?: string };

function SidePart({ side, part }: { side: BookSide; part: PairPart }) {
  const theme = useTheme();
  return (
    <Box
      component="span"
      title={part.note}
      sx={{
        color: part.bad ? 'error.main' : sideColor(theme, side),
        textDecoration: part.note !== undefined ? 'underline dotted' : undefined,
      }}
    >
      {part.text}
    </Box>
  );
}

/** Paragraphs split on blank lines, with a bold "Good:" or "Bad:" label. */
function TooltipText({ text }: { text: string }) {
  return (
    <Box sx={{ display: 'grid', gap: 1, py: 0.5 }}>
      {text.split('\n\n').map((paragraph) => {
        const label = /^(Good|Bad):/.exec(paragraph)?.[0];
        return (
          <span key={paragraph}>
            {label !== undefined && <b>{label}</b>}
            {label !== undefined ? paragraph.slice(label.length) : paragraph}
          </span>
        );
      })}
    </Box>
  );
}

// A custom header drops the grid's description tooltip, so it is added back here.
function PairHeader({ name, description }: { name: string; description: string }) {
  const theme = useTheme();
  return (
    <Tooltip title={<TooltipText text={description} />}>
      <Box component="span" sx={{ fontWeight: 500 }}>
        {name}
        {' '}
        <Box component="span" sx={{ color: sideColor(theme, 'buy') }}>B</Box>
        /
        <Box component="span" sx={{ color: sideColor(theme, 'sell') }}>S</Box>
      </Box>
    </Tooltip>
  );
}

/**
 * Buy and sell values in one cell, in the Item page's buy and sell colors, so the grid fits
 * without scrolling sideways.
 */
function pairColumn(options: {
  field: string;
  headerName: string;
  minWidth: number;
  description: string;
  sortValue: (row: TradeRow) => number;
  buy: (row: TradeRow) => PairPart;
  sell: (row: TradeRow) => PairPart;
}): GridColDef<TradeRow> {
  return {
    field: options.field,
    headerName: options.headerName,
    flex: 1.2,
    minWidth: options.minWidth,
    align: 'right',
    headerAlign: 'right',
    description: options.description,
    valueGetter: (_value, row) => options.sortValue(row),
    renderHeader: () => (
      <PairHeader name={options.headerName} description={options.description} />
    ),
    renderCell: (params) => (
      <span>
        <SidePart side="buy" part={options.buy(params.row)} />
        <Box component="span" sx={{ color: 'text.secondary' }}>{' / '}</Box>
        <SidePart side="sell" part={options.sell(params.row)} />
      </span>
    ),
  };
}

function profitColumn(
  field: 'margin' | 'profitPerUnit' | 'profitPerDay',
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
): GridColDef<TradeRow> {
  return {
    ...numberColumn(field, headerName, formatValue, description),
    minWidth: field === 'margin' ? 80 : 100,
    renderCell: (params) => (
      <Box component="span" sx={{ color: profitColor(params.row[field]) }}>
        {formatValue(params.row[field])}
      </Box>
    ),
  };
}
