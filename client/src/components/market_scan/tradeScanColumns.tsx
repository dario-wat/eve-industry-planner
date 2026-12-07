import { Box, useTheme } from '@mui/material';
import { GridColDef } from '@mui/x-data-grid';
import { BookSide, CompetitionSideRes, TradeFlowSideRes } from '@internal/shared';
import {
  formatIsk,
  formatNumber,
  formatNumberScale,
  formatShare,
  formatSignedPercent,
} from 'common/format';
import { SideChip, profitColor, sideColor } from 'components/trade/tradeVisuals';
import { RichHelp, RichTooltip, TierIcon } from 'components/util/RichTooltip';
import { MIN_COVERED_HOURS, formatHours } from 'components/trade/competition';
import { ItemCell } from './scanCells';
import {
  DEPTH_DAYS_BAD,
  DEPTH_DAYS_GOOD,
  DRIFT_OF_PROFIT_BAD,
  DRIFT_OF_PROFIT_GOOD,
  ORDERS_BAD,
  ORDERS_GOOD,
  RELISTS_BAD,
  RELISTS_GOOD,
  SKEW_BAD,
  SKEW_GOOD,
  TradeRow,
  TradeTier,
  depthDays,
  depthTier,
  driftTier,
  ordersTier,
  relistsTier,
  skewTier,
  UNKNOWN_SHARE_NOTE,
  undercutHours,
} from './tradeScan';

/** The book spread counts as out of line when it is this many times the usual spread. */
const WIDE_SPREAD_FACTOR = 1.5;
/** The server's competition window. */
const COMPETITION_DAYS = 7;

const baseColumns: GridColDef<TradeRow>[] = [
  {
    field: 'name',
    headerName: 'Item',
    description: 'Candidates with orders on both sides at the sell station. Click a row to open '
      + 'the item.',
    flex: 1,
    minWidth: 300,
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
    'The volume share of what the slower side trades: median units traded per day times the '
    + 'slower side\'s share of Flow/day, or half of it while there is no flow.', 66),
  pairColumn({
    field: 'flow',
    headerName: 'Flow/day',
    width: 130,
    help: {
      summary: 'Units traded per day on each side in Jita and Perimeter over the full days of the '
        + 'window picked above, from the order book poll: partial fills plus vanished orders '
        + 'judged filled. While the poll has fewer days than the window, it is divided by the days '
        + 'it has. A round trip only goes as fast as the slower side. Orders listed and filled '
        + 'between two polls are never seen. Hover a value for the days it covers and the units '
        + 'on vanished orders not judged either way; underlined where those are over '
        + `${formatShare(UNKNOWN_SHARE_NOTE)} of the side.`,
      buy: 'Units sold into buy orders: how fast buy orders like yours fill.',
      sell: 'Units bought from sell orders: how fast sell orders like yours fill.',
      good: `The busier side is at most ${SKEW_GOOD} times the slower one. Both legs fill.`,
      middle: `${SKEW_GOOD}–${SKEW_BAD} times. One leg waits; Units/day already allows for it.`,
      bad: `${SKEW_BAD} times or more. One of your orders sits while the other side clears.`,
      footer: 'The sort goes by the skew, busier side over slower.',
    },
    sortValue: (row) => row.flowSkew ?? Infinity,
    tier: skewTier,
    buy: (row) => flowPart(row.flow?.buy ?? null, row.flow?.daysCovered ?? 0),
    sell: (row) => flowPart(row.flow?.sell ?? null, row.flow?.daysCovered ?? 0),
  }),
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
  pairColumn({
    field: 'undercuts',
    headerName: 'Undercut',
    width: 112,
    help: {
      summary: `How often a different order took the top at a better price, over the last `
        + `${COMPETITION_DAYS} days at the sell station: hours of record per undercut. Underlined `
        + `where under ${MIN_COVERED_HOURS} hours are recorded.`,
      buy: 'Undercuts among buy orders a seller at the sell station can fill.',
      sell: 'Undercuts among sell orders at the sell station.',
      footer: 'Undercut more than once a day, you are off the top when you come back to relist '
        + 'once a day; Drift/day says how far behind. Sorted by the side undercut more often.',
    },
    sortValue: (row) => undercutHours(row) ?? -1,
    buy: (row) => undercutPart(row.buyCompetition),
    sell: (row) => undercutPart(row.sellCompetition),
  }),
  pairColumn({
    field: 'drift',
    headerName: 'Drift/day',
    width: 128,
    help: {
      summary: 'How far the top moves toward the other side in a day, as a share of the price: '
        + 'how far behind a day-old order at the top would be. Median of hourly samples over the '
        + `last ${COMPETITION_DAYS} days. Negative when the top moved away. Needs a little over a `
        + 'day of record.',
      buy: 'How much the best buy price a seller at the sell station can fill rises in a day.',
      sell: 'How much the best sell price at the sell station falls in a day.',
      good: `Both sides together move less than ${formatShare(DRIFT_OF_PROFIT_GOOD)} of the `
        + 'profit per unit in a day. One relist a day keeps you near the top cheaply.',
      middle: `${formatShare(DRIFT_OF_PROFIT_GOOD)}–${formatShare(DRIFT_OF_PROFIT_BAD)} of the `
        + 'profit per unit a day.',
      bad: `${formatShare(DRIFT_OF_PROFIT_BAD)} or more of the profit per unit a day. `
        + 'Competitors eat the spread faster than you follow.',
      footer: 'The sort goes by the faster-moving side.',
    },
    sortValue: (row) => Math.max(
      row.buyCompetition?.driftPerDay ?? -Infinity,
      row.sellCompetition?.driftPerDay ?? -Infinity,
    ),
    tier: driftTier,
    buy: (row) => driftPart(row.buyCompetition),
    sell: (row) => driftPart(row.sellCompetition),
  }),
  pairColumn({
    field: 'repricers',
    headerName: 'Repricers',
    width: 92,
    help: {
      summary: `Orders that undercut by changing their price in the last ${COMPETITION_DAYS} days: `
        + 'roughly the traders who will undercut you again after you relist. Your own orders count '
        + 'too. Hover a value for the share of undercuts that were new listings instead, which '
        + 'are often one-off sellers.',
      buy: 'Buy orders that undercut by repricing.',
      sell: 'Sell orders that undercut by repricing.',
      footer: 'Sorted by the side with more.',
    },
    sortValue: (row) => Math.max(
      row.buyCompetition?.repricers ?? 0,
      row.sellCompetition?.repricers ?? 0,
    ),
    buy: (row) => repricersPart(row.buyCompetition),
    sell: (row) => repricersPart(row.sellCompetition),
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

export const tradeScanColumns = baseColumns.map(withHelpHeader);

function coverageNote(stats: CompetitionSideRes): string | undefined {
  return stats.coveredHours < MIN_COVERED_HOURS
    ? `Only ${formatHours(stats.coveredHours)} of record`
    : undefined;
}

function undercutPart(stats: CompetitionSideRes | null): PairPart {
  if (stats === null) {
    return { text: '—' };
  }
  return {
    text: stats.hoursPerUndercut === null ? 'none' : formatHours(stats.hoursPerUndercut),
    note: coverageNote(stats),
  };
}

function flowPart(side: TradeFlowSideRes | null, daysCovered: number): PairPart {
  if (side === null) {
    return { text: '—' };
  }
  const seen = side.units + side.unknownUnits;
  return {
    text: formatUnitsCompact(side.units),
    note: seen > 0 && side.unknownUnits / seen > UNKNOWN_SHARE_NOTE
      ? `${formatShare(side.unknownUnits / seen)} not judged filled or cancelled`
      : undefined,
    hint: [
      `Over ${daysCovered} day${daysCovered === 1 ? '' : 's'}`,
      side.unknownUnits > 0
        ? `${formatUnitsCompact(side.unknownUnits)}/day more on vanished orders not judged either way`
        : undefined,
    ].filter((text) => text !== undefined).join('. '),
  };
}

function driftPart(stats: CompetitionSideRes | null): PairPart {
  if (stats?.driftPerDay == null) {
    return { text: '—' };
  }
  return { text: formatSignedPercent(stats.driftPerDay), note: coverageNote(stats) };
}

function repricersPart(stats: CompetitionSideRes | null): PairPart {
  if (stats === null) {
    return { text: '—' };
  }
  return {
    text: formatNumber(stats.repricers),
    note: coverageNote(stats),
    hint: stats.newListingShare === null
      ? undefined
      : `${formatShare(stats.newListingShare)} of undercuts were new listings`,
  };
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

function formatUnitsCompact(value: number): string {
  return formatUnits(value).replace(' ', '');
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

/** `note` is a caveat and underlines the value; `hint` only shows on hover. */
type PairPart = { text: string; bad?: boolean; note?: string; hint?: string };

function SidePart({ side, part }: { side: BookSide; part: PairPart }) {
  const theme = useTheme();
  const title = [part.note, part.hint].filter((text) => text !== undefined).join('. ');
  return (
    <Box
      component="span"
      title={title === '' ? undefined : title}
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
