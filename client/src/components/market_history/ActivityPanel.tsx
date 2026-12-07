import useAxios from 'axios-hooks';
import { ReactNode, useMemo } from 'react';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import {
  BookSide,
  CompetitionSideRes,
  MarketOrdersRes,
  TopTenureRes,
  TradeActivityDayRes,
  TradeActivityRes,
  TradeActivityStationRes,
  TradeCompetitionSideRes,
  TradeFlowDayRes,
} from '@internal/shared';
import { formatNumber, formatNumberScale, formatShare, formatSignedPercent } from 'common/format';
import EChart from 'components/util/EChart';
import { PanelLoading, sideColor, SideChip } from 'components/trade/tradeVisuals';
import { formatHours, MIN_COVERED_HOURS, undercutCadence } from 'components/trade/competition';
import { dailyOption, flowOption, heatmapOption, tenureOption } from './activityChartOptions';
import { RecentTable, StationsTable, TopChangesTable } from './ActivityTables';

/** Competitor activity for one item, from the order book poll. */
export default function ActivityPanel({ typeId }: { typeId: number }) {
  const [{ data, error }] = useAxios<TradeActivityRes | null>(`/trade_activity/${typeId}`);
  const [{ data: myOrders }] = useAxios<MarketOrdersRes | null>(`/market_orders?typeId=${typeId}`);
  const myOrderIds = useMemo(
    () => new Set((myOrders ?? []).map(order => order.orderId)),
    [myOrders],
  );

  if (error) {
    return <Typography color="error" variant="body2">Could not load activity.</Typography>;
  }
  if (data === undefined) {
    return <PanelLoading />;
  }
  if (data === null) {
    return null;
  }

  const sellStation = data.sellLocationName ?? 'the sell station';
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
        gap: 1.5,
      }}
    >
      <SideCard
        side="buy"
        title="Buy orders"
        subtitle="Jita and Perimeter"
        stations={data.last24h.filter(s => s.isBuy)}
        unitsLabel="Units sold into them"
        days={data.days}
      />
      <SideCard
        side="sell"
        title="Sell orders"
        subtitle={sellStation}
        stations={data.last24h.filter(s => !s.isBuy && s.locationId === data.sellLocationId)}
        unitsLabel="Units bought from them"
        days={data.days}
      />
      <FlowCard days={data.flowDays} />
      <CompetitionCard
        side="buy"
        subtitle={`Buy orders a seller at ${sellStation} can fill`}
        data={data.competition.buy}
        windowDays={data.competition.windowDays}
        heatmapDays={data.competition.heatmapDays}
      />
      <CompetitionCard
        side="sell"
        subtitle={`Sell orders at ${sellStation}`}
        data={data.competition.sell}
        windowDays={data.competition.windowDays}
        heatmapDays={data.competition.heatmapDays}
      />
      <Card
        title="Top of the book changes"
        help={`Every change of the order on top at ${sellStation}, newest first. A highlighted `
          + 'row is one of your open orders.'}
      >
        <TopChangesTable changes={data.competition.recent} myOrderIds={myOrderIds} />
      </Card>
      <Card title="Last 24 hours by station">
        <StationsTable stations={data.last24h} />
      </Card>
      <Card
        title="Latest moves"
        help="The newest reprices and new orders. A highlighted row is one of your open orders."
      >
        <RecentTable data={data} myOrderIds={myOrderIds} />
      </Card>
    </Box>
  );
}

function Card(props: { title: string; help?: string; children: ReactNode }) {
  const title = (
    <Typography
      variant="subtitle2"
      sx={{ width: 'fit-content', cursor: props.help ? 'help' : undefined }}
    >
      {props.title}
    </Typography>
  );
  return (
    <Box
      sx={{
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
        px: 1.5,
        py: 1,
        minWidth: 0,
        overflowX: 'auto',
      }}
    >
      <Box sx={{ mb: 0.75 }}>
        {props.help ? <Tooltip title={props.help}>{title}</Tooltip> : title}
      </Box>
      {props.children}
    </Box>
  );
}

function SideCard(props: {
  side: BookSide;
  title: string;
  subtitle: string;
  stations: TradeActivityStationRes[];
  unitsLabel: string;
  days: TradeActivityDayRes[];
}) {
  const theme = useTheme();
  const color = sideColor(theme, props.side);
  const repriced = props.stations.reduce((total, s) => total + s.repriced, 0);
  const orders = props.stations.reduce((total, s) => total + s.repricingOrders, 0);
  const appeared = props.stations.reduce((total, s) => total + s.appeared, 0);
  const units = props.stations.reduce((total, s) => total + s.unitsTraded, 0);
  return (
    <Box
      sx={{
        border: 1,
        borderColor: 'divider',
        borderTop: 3,
        borderTopColor: color,
        borderRadius: 1,
        bgcolor: 'background.paper',
        px: 1.5,
        py: 1,
        minWidth: 0,
      }}
    >
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.75 }}>
        <SideChip side={props.side} />
        <Typography variant="subtitle2">{props.title}</Typography>
        <Typography variant="caption" color="text.secondary">{props.subtitle}</Typography>
      </Box>
      <SectionLabel>Last 24 hours</SectionLabel>
      <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
        <Stat
          label="Reprices"
          help="Price changes, and how many different orders made them"
          value={formatNumber(repriced)}
          detail={orders > 0 ? `by ${formatNumber(orders)} order${orders === 1 ? '' : 's'}` : undefined}
          color={color}
        />
        <Stat label="New orders" value={formatNumber(appeared)} />
        <Stat label={props.unitsLabel} value={formatNumberScale(units)} />
      </Box>
      <SectionLabel top>Per day</SectionLabel>
      <DailyChart days={props.days} side={props.side} />
    </Box>
  );
}

const FLOW_STAT_DAYS = 7;

/** Units leaving each side's orders, from the trade ledger, across the whole width. */
function FlowCard({ days }: { days: TradeFlowDayRes[] }) {
  const theme = useTheme();
  const option = useMemo(() => flowOption(theme, days), [theme, days]);
  const today = new Date().toISOString().slice(0, 10);
  const full = days.filter((day) => day.date < today).slice(-FLOW_STAT_DAYS);
  const perDay = (pick: (day: TradeFlowDayRes) => number) =>
    full.length === 0 ? 0 : full.reduce((total, day) => total + pick(day), 0) / full.length;
  const buy = perDay((day) => day.buy.units);
  const sell = perDay((day) => day.sell.units);
  const unknown = perDay((day) => day.buy.unknownUnits + day.sell.unknownUnits);
  const most = Math.max(buy, sell);
  const least = Math.min(buy, sell);
  return (
    <Box sx={{ gridColumn: '1 / -1', minWidth: 0 }}>
      <Card
        title="Trade flow"
        help={'Units leaving orders in Jita and Perimeter, per UTC day, from the order book poll: '
          + 'partial fills plus vanished orders judged filled. The pale part of each bar is '
          + 'vanished orders judged neither filled nor cancelled. Orders listed and filled '
          + 'between two polls are never seen. Today is partial.'}
      >
        {days.length === 0
          ? (
            <Typography variant="body2" color="text.secondary">
              No trade flow recorded yet.
            </Typography>
          )
          : (
            <>
              <SectionLabel>{`Last ${full.length} full days, per day`}</SectionLabel>
              <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                <Stat
                  label="Sold into buy orders"
                  help="How fast buy orders like yours fill"
                  value={formatNumberScale(buy)}
                  color={sideColor(theme, 'buy')}
                />
                <Stat
                  label="Bought from sell orders"
                  help="How fast sell orders like yours fill"
                  value={formatNumberScale(sell)}
                  color={sideColor(theme, 'sell')}
                />
                <Stat
                  label="Skew"
                  help={'The busier side over the slower one. A round trip only goes as fast as '
                    + 'the slower side.'}
                  value={most === 0 ? '—' : least === 0 ? 'one-sided' : `${formatNumber(most / least, 1)}×`}
                  detail={most === 0 ? undefined : `${buy >= sell ? 'buy' : 'sell'} side busier`}
                />
                <Stat
                  label="Not judged"
                  help={'Units on vanished orders judged neither filled nor cancelled, as a share '
                    + 'of everything seen leaving orders'}
                  value={buy + sell + unknown === 0
                    ? '—'
                    : formatShare(unknown / (buy + sell + unknown))}
                />
              </Box>
              <SectionLabel top>Per day</SectionLabel>
              <EChart option={option} height={220} />
            </>
          )}
      </Card>
    </Box>
  );
}

function CompetitionCard(props: {
  side: BookSide;
  subtitle: string;
  data: TradeCompetitionSideRes;
  windowDays: number;
  heatmapDays: number;
}) {
  const theme = useTheme();
  const color = sideColor(theme, props.side);
  const { stats, heatmap, tenures } = props.data;
  return (
    <Box
      sx={{
        border: 1,
        borderColor: 'divider',
        borderTop: 3,
        borderTopColor: color,
        borderRadius: 1,
        bgcolor: 'background.paper',
        px: 1.5,
        py: 1,
        minWidth: 0,
      }}
    >
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.75 }}>
        <SideChip side={props.side} />
        <Typography variant="subtitle2">Top of the book</Typography>
        <Typography variant="caption" color="text.secondary">{props.subtitle}</Typography>
      </Box>
      {stats === null
        ? (
          <Typography variant="body2" color="text.secondary">
            No top-of-book record yet. It is kept for candidates only.
          </Typography>
        )
        : <CompetitionStats stats={stats} windowDays={props.windowDays} color={color} />}
      <SectionLabel top>
        {`When undercuts happen, last ${props.heatmapDays} days (UTC)`}
      </SectionLabel>
      <UndercutHeatmap cells={heatmap} side={props.side} />
      <SectionLabel top>{`Time on top, last ${props.windowDays} days`}</SectionLabel>
      <TenureChart tenures={tenures} side={props.side} />
    </Box>
  );
}

function CompetitionStats(props: { stats: CompetitionSideRes; windowDays: number; color: string }) {
  const { stats } = props;
  return (
    <>
      <SectionLabel>
        {`Last ${props.windowDays} days · ${formatHours(stats.coveredHours)} recorded`}
        {stats.coveredHours < MIN_COVERED_HOURS && ' · too short to rely on'}
      </SectionLabel>
      <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
        <Stat
          label="Undercut every"
          help="Hours of record per time a different order took the top at a better price"
          value={stats.hoursPerUndercut === null ? 'never' : formatHours(stats.hoursPerUndercut)}
          detail={`${undercutCadence(stats)} · ${formatNumber(stats.undercuts)} in all`}
          color={props.color}
        />
        <Stat
          label="Drift/day"
          help={'Median move of the top toward the other side over 24 hours: how far behind a '
            + 'day-old order at the top would be. Negative when it moved away.'}
          value={stats.driftPerDay === null ? '—' : formatSignedPercent(stats.driftPerDay)}
          detail={stats.driftPerDay === null ? 'needs over a day of record' : undefined}
        />
        <Stat
          label="Repricers"
          help={'Orders that undercut by changing their price: roughly the traders who will '
            + 'undercut you again after you relist. Your own orders count too.'}
          value={formatNumber(stats.repricers)}
          detail={stats.newListingShare === null
            ? undefined
            : `${formatShare(stats.newListingShare)} of undercuts were new listings`}
        />
        <Stat
          label="Typical undercut"
          help="Median step of an undercut, as a share of the price it beat"
          value={stats.medianUndercut === null ? '—' : formatStep(stats.medianUndercut)}
        />
      </Box>
    </>
  );
}

function formatStep(share: number): string {
  if (share < 0.0001) {
    return '<0.01%';
  }
  return share < 0.01 ? `${formatNumber(share * 100, 2)}%` : formatShare(share);
}

function UndercutHeatmap(props: { cells: number[][]; side: BookSide }) {
  const theme = useTheme();
  const { cells, side } = props;
  const option = useMemo(() => heatmapOption(theme, cells, side), [theme, cells, side]);
  return <EChart option={option} height={190} />;
}

function TenureChart(props: { tenures: TopTenureRes[]; side: BookSide }) {
  const theme = useTheme();
  const { tenures, side } = props;
  const option = useMemo(() => tenureOption(theme, tenures, side), [theme, tenures, side]);
  return <EChart option={option} height={170} />;
}

function SectionLabel({ top, children }: { top?: boolean; children: ReactNode }) {
  return (
    <Typography
      variant="overline"
      color="text.secondary"
      component="div"
      sx={{ lineHeight: 1.5, mt: top ? 1.5 : 0 }}
    >
      {children}
    </Typography>
  );
}

function Stat(props: { label: string; value: string; detail?: string; help?: string; color?: string }) {
  const label = (
    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
      {props.label}
    </Typography>
  );
  return (
    <Box>
      {props.help
        ? <Tooltip title={props.help}><Box sx={{ cursor: 'help' }}>{label}</Box></Tooltip>
        : label}
      <Typography variant="h5" component="div" sx={{ fontWeight: 'bold', lineHeight: 1.2, color: props.color }}>
        {props.value}
      </Typography>
      {props.detail && (
        <Typography variant="caption" color="text.secondary">{props.detail}</Typography>
      )}
    </Box>
  );
}

function DailyChart(props: { days: TradeActivityDayRes[]; side: BookSide }) {
  const theme = useTheme();
  const { days, side } = props;
  const option = useMemo(() => dailyOption(theme, days, side), [theme, days, side]);
  return <EChart option={option} height={220} />;
}
