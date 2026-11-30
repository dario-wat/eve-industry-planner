import { useEffect, useMemo, useState } from 'react';
import useAxios from 'axios-hooks';
import { formatDistanceToNowStrict } from 'date-fns';
import {
  Alert,
  Box,
  MenuItem,
  TextField,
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
import {
  PanelLoading,
  SideChip,
  profitColor,
  sideColor,
} from 'components/market_history/tradeVisuals';
import { RichHelp, RichTooltip, TierIcon } from 'components/util/RichTooltip';
import { ScanRow, parseFloor, parseIskMillions, parsePercent } from './marketHistoryScan';
import { ItemCell } from './scanCells';
import {
  DEPTH_DAYS_BAD,
  DEPTH_DAYS_GOOD,
  ORDERS_BAD,
  ORDERS_GOOD,
  RELISTS_BAD,
  RELISTS_GOOD,
  TradeRow,
  TradeTier,
  depthDays,
  depthTier,
  filterTradeRows,
  ordersTier,
  relistsTier,
  tradeRows,
} from './tradeScan';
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

const baseColumns: GridColDef<TradeRow>[] = [
  {
    field: 'name',
    headerName: 'Item',
    description: 'Candidates with orders on both sides at the sell station. Click a row to open '
      + 'the item.',
    flex: 1,
    minWidth: 160,
    renderCell: (params) => (
      <ItemCell typeId={params.row.typeId} categoryId={params.row.categoryId} name={params.row.name} />
    ),
  },
  pairColumn({
    field: 'prices',
    headerName: 'Price',
    width: 125,
    help: {
      summary: 'The prices the trade is worked out at: the book, held within the usual daily low '
        + 'and high. Underlined where the book price was moved; hover it for the book price.',
      buy: 'Best buy order a seller at the sell station can fill, raised to the usual daily low.',
      sell: 'Best sell order at the sell station, lowered to the usual daily high.',
      footer: 'Sorted by the sell price.',
    },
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
    'The volume share of median units traded per day.', 66),
  numberColumn('medianIsk', 'Median ISK/day', formatIsk, 'Median ISK traded per day in The '
    + 'Forge in the window picked above; days with no trades count as zero.', 70),
  {
    field: 'spreads',
    headerName: 'Spread',
    width: 100,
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
    width: 104,
    help: {
      summary: 'How many times you can reprice your order before the trade stops breaking even, '
        + 'if the other side never moves. Each reprice costs a fee.',
      buy: 'Reprices your buy order can take.',
      sell: 'Reprices your sell order can take.',
      good: `${RELISTS_GOOD} or more. You can keep fighting for the top spot.`,
      middle: `${RELISTS_BAD + 1}–${RELISTS_GOOD - 1}. Room for a few undercuts; keep an eye on it.`,
      bad: `0–${RELISTS_BAD}, red at 0. One or two undercuts eat the whole profit.`,
      footer: 'The icon goes by the side with fewer relists, and so does the sort.',
    },
    sortValue: (row) => Math.min(row.maxBuyRelists ?? 0, row.maxSellRelists ?? 0),
    tier: relistsTier,
    buy: (row) => ({ text: relists(row.maxBuyRelists), bad: row.maxBuyRelists === 0 }),
    sell: (row) => ({ text: relists(row.maxSellRelists), bad: row.maxSellRelists === 0 }),
  }),
  pairColumn({
    field: 'orders',
    headerName: 'Orders',
    width: 104,
    help: {
      summary: 'The orders you compete with for the top spot.',
      buy: 'Buy orders a seller at the sell station can fill, ranged ones included.',
      sell: 'Sell orders at the sell station.',
      good: `${ORDERS_GOOD} or fewer. You stay on top longer between reprices.`,
      middle: `${ORDERS_GOOD + 1}–${ORDERS_BAD - 1}. Steady competition; check the item's Activity `
        + 'tab for how often they reprice.',
      bad: `${ORDERS_BAD} or more. Expect to be outbid often and to use up your relists.`,
      footer: 'The icon goes by the side with more orders, and so does the sort.',
    },
    sortValue: (row) => Math.max(row.buyOrders, row.sellOrders),
    tier: ordersTier,
    buy: (row) => ({ text: formatNumber(row.buyOrders) }),
    sell: (row) => ({ text: formatNumber(row.sellOrders) }),
  }),
  numberColumn('medianUnits', 'Volume/day', formatUnits, 'Median units traded per day in The '
    + 'Forge in the window picked above: the whole market, not your share.', 64),
  pairColumn({
    field: 'depth',
    headerName: 'Depth 1%',
    width: 130,
    help: {
      summary: 'Units on orders within 1% of the best price. Compare it with Volume/day, '
        + 'the market\'s daily units, next to it.',
      buy: 'Units wanted near the best buy price.',
      sell: 'Units offered near the best sell price.',
      good: `${DEPTH_DAYS_GOOD} day of volume or less. Your order fills soon once it is on top.`,
      middle: `${DEPTH_DAYS_GOOD}–${DEPTH_DAYS_BAD} days of volume. Fills slow down quickly if `
        + 'you slip off the top.',
      bad: `Over ${DEPTH_DAYS_BAD} days of volume. A crowded top: you get undercut often and `
        + 'wait long to fill whenever you are not first.',
      footer: 'The icon goes by the deeper side, and the sort by its days of volume.',
    },
    sortValue: depthDays,
    tier: depthTier,
    buy: (row) => ({ text: formatCompact(row.buyDepth) }),
    sell: (row) => ({ text: formatCompact(row.sellDepth) }),
  }),
];

const columns = baseColumns.map(withHelpHeader);

const UNSORTED_HEADER_ICONS = '& .MuiDataGrid-columnHeader:not(.MuiDataGrid-columnHeader--sorted) '
  + '.MuiDataGrid-iconButtonContainer';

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
          sx={{
            ...smallGridSx,
            '& .MuiDataGrid-row': { cursor: 'pointer' },
            '& .MuiDataGrid-cell, & .MuiDataGrid-columnHeader': { px: '8px' },
            // The sort arrow only on the sorted column, not on hover, so headers keep their width.
            [UNSORTED_HEADER_ICONS]: { display: 'none' },
          }}
        />
      </WorkspaceFill>
    </>
  );
}

const MAX_SHOWN_RELISTS = 99;

function relists(count: number | null): string {
  if (count === null) {
    return '—';
  }
  return count > MAX_SHOWN_RELISTS ? `${MAX_SHOWN_RELISTS}+` : formatNumber(count);
}

/** "6.2M": formatNumberScale without the space, for the tight buy / sell cells. */
function formatCompact(value: number): string {
  return formatNumberScale(value).replace(' ', '');
}

function formatUnits(value: number): string {
  return value < 10 ? value.toFixed(value < 1 ? 2 : 1) : formatNumberScale(value);
}

function numberColumn(
  field: keyof TradeRow,
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
  width = 95,
): GridColDef<TradeRow> {
  return {
    field,
    headerName,
    width,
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

type PairHelp = Omit<RichHelp, 'title' | 'badges' | 'details'> & { buy: string; sell: string };

const headerTextSx = {
  display: 'block',
  fontWeight: 'bold',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

/**
 * The grid's own description tooltip shows only the description; this one leads with the column
 * name, which narrow columns cut off.
 */
function withHelpHeader(column: GridColDef<TradeRow>): GridColDef<TradeRow> {
  const { headerName, description } = column;
  if (column.renderHeader !== undefined || headerName === undefined || description == null) {
    return column;
  }
  return {
    ...column,
    renderHeader: () => (
      <RichTooltip help={{ title: headerName, summary: description }}>
        <Box component="span" sx={headerTextSx}>{headerName}</Box>
      </RichTooltip>
    ),
  };
}

// A custom header drops the grid's description tooltip, so it is added back here.
function PairHeader({ name, help }: { name: string; help: PairHelp }) {
  const theme = useTheme();
  const { buy, sell, ...rest } = help;
  return (
    <RichTooltip
      help={{
        ...rest,
        title: name,
        badges: (
          <>
            <SideChip side="buy" />
            <SideChip side="sell" />
          </>
        ),
        details: [
          { label: 'Buy', color: sideColor(theme, 'buy'), text: buy },
          { label: 'Sell', color: sideColor(theme, 'sell'), text: sell },
        ],
      }}
    >
      <Box component="span" sx={headerTextSx}>
        {name}
        {' '}
        <Box component="span" sx={{ fontSize: 11 }}>
          <Box component="span" sx={{ color: sideColor(theme, 'buy') }}>B</Box>
          /
          <Box component="span" sx={{ color: sideColor(theme, 'sell') }}>S</Box>
        </Box>
      </Box>
    </RichTooltip>
  );
}

/**
 * Buy and sell values in one cell, in the Item page's buy and sell colors, so the grid fits
 * without scrolling sideways.
 */
function pairColumn(options: {
  field: string;
  headerName: string;
  width: number;
  help: PairHelp;
  sortValue: (row: TradeRow) => number;
  tier?: (row: TradeRow) => TradeTier | null;
  buy: (row: TradeRow) => PairPart;
  sell: (row: TradeRow) => PairPart;
}): GridColDef<TradeRow> {
  return {
    field: options.field,
    headerName: options.headerName,
    width: options.width,
    align: 'right',
    headerAlign: 'right',
    description: options.help.summary,
    valueGetter: (_value, row) => options.sortValue(row),
    renderHeader: () => (
      <PairHeader name={options.headerName} help={options.help} />
    ),
    renderCell: (params) => {
      const tier = options.tier?.(params.row) ?? null;
      return (
        <Box
          component="span"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap' }}
        >
          <span>
            <SidePart side="buy" part={options.buy(params.row)} />
            <Box component="span" sx={{ color: 'text.secondary' }}>{' / '}</Box>
            <SidePart side="sell" part={options.sell(params.row)} />
          </span>
          <Box sx={{ display: 'flex', width: 16, flexShrink: 0 }}>
            {tier !== null && <TierIcon tier={tier} size={16} />}
          </Box>
        </Box>
      );
    },
  };
}

function profitColumn(
  field: 'margin' | 'profitPerUnit' | 'profitPerDay',
  headerName: string,
  formatValue: (value: number) => string,
  description?: string,
): GridColDef<TradeRow> {
  return {
    ...numberColumn(field, headerName, formatValue, description, field === 'margin' ? 66 : 76),
    renderCell: (params) => (
      <Box component="span" sx={{ color: profitColor(params.row[field]) }}>
        {formatValue(params.row[field])}
      </Box>
    ),
  };
}
