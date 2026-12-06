import { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import { format, formatDistanceToNowStrict } from 'date-fns';
import {
  BookSide,
  TopChangeRes,
  TradeActivityRes,
  TradeActivityStationRes,
} from '@internal/shared';
import { formatNumber, formatNumberScale } from 'common/format';
import { sideColor, SideChip } from 'components/trade/tradeVisuals';

const CAUSE_LABELS: Record<TopChangeRes['cause'], string> = {
  start: 'First seen',
  beaten: 'Undercut',
  repriced: 'Top repriced',
  left: 'Top left',
};

export function TopChangesTable(props: { changes: TopChangeRes[]; myOrderIds: ReadonlySet<number> }) {
  const theme = useTheme();
  if (props.changes.length === 0) {
    return <Typography variant="body2" color="text.secondary">No changes recorded yet.</Typography>;
  }
  return (
    <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
      <CompactTable head={['When', '', 'What', 'Price', 'Change', '']} rightAligned={[3, 4]} sticky>
        {props.changes.map((change, index) => {
          const side: BookSide = change.isBuy ? 'buy' : 'sell';
          const diff = change.price === null || change.previousPrice === null
            ? null
            : change.price - change.previousPrice;
          const mine = change.orderId !== null && props.myOrderIds.has(change.orderId);
          return (
            <TableRow key={index} sx={mine ? { bgcolor: 'action.selected' } : undefined}>
              <TableCell sx={{ color: 'text.secondary' }}>
                <Tooltip title={format(new Date(change.observedAt), 'd MMM HH:mm')}>
                  <span>
                    {formatDistanceToNowStrict(new Date(change.observedAt), { addSuffix: true })}
                  </span>
                </Tooltip>
              </TableCell>
              <TableCell><SideChip side={side} /></TableCell>
              <TableCell>
                {change.price === null ? 'Side emptied' : CAUSE_LABELS[change.cause]}
              </TableCell>
              <TableCell align="right" sx={{ color: sideColor(theme, side), fontWeight: 'bold' }}>
                {change.price === null ? '—' : formatNumber(change.price, 2)}
              </TableCell>
              <TableCell align="right" sx={{ color: 'text.secondary' }}>
                {diff === null ? '' : `${diff > 0 ? '+' : ''}${formatNumber(diff, 2)}`}
              </TableCell>
              <TableCell sx={{ fontWeight: 'bold' }}>{mine ? 'You' : ''}</TableCell>
            </TableRow>
          );
        })}
      </CompactTable>
    </Box>
  );
}

export function StationsTable({ stations }: { stations: TradeActivityStationRes[] }) {
  if (stations.length === 0) {
    return <Typography variant="body2" color="text.secondary">No activity in the last 24 hours.</Typography>;
  }
  return (
    <CompactTable head={['', 'Station', 'Reprices', 'By orders', 'New', 'Units traded']} rightAligned={[2, 3, 4, 5]}>
      {stations.map(station => (
        <TableRow key={`${station.locationId}:${station.isBuy}`}>
          <TableCell><SideChip side={station.isBuy ? 'buy' : 'sell'} /></TableCell>
          <TableCell>{station.locationName ?? `Location ${station.locationId}`}</TableCell>
          <TableCell align="right" sx={{ fontWeight: 'bold' }}>{formatNumber(station.repriced)}</TableCell>
          <TableCell align="right">{formatNumber(station.repricingOrders)}</TableCell>
          <TableCell align="right">{formatNumber(station.appeared)}</TableCell>
          <TableCell align="right">{formatNumberScale(station.unitsTraded)}</TableCell>
        </TableRow>
      ))}
    </CompactTable>
  );
}

export function RecentTable(props: { data: TradeActivityRes; myOrderIds: ReadonlySet<number> }) {
  const theme = useTheme();
  if (props.data.recent.length === 0) {
    return <Typography variant="body2" color="text.secondary">No reprices or new orders yet.</Typography>;
  }
  return (
    <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
      <CompactTable head={['When', '', 'Station', 'Price', 'Change', '']} rightAligned={[3, 4]} sticky>
        {props.data.recent.map((event, index) => {
          const side: BookSide = event.isBuy ? 'buy' : 'sell';
          const change = event.previousPrice === null ? null : event.price - event.previousPrice;
          const mine = props.myOrderIds.has(event.orderId);
          return (
            <TableRow key={index} sx={mine ? { bgcolor: 'action.selected' } : undefined}>
              <TableCell sx={{ color: 'text.secondary' }}>
                <Tooltip title={format(new Date(event.observedAt), 'd MMM HH:mm')}>
                  <span>{formatDistanceToNowStrict(new Date(event.observedAt), { addSuffix: true })}</span>
                </Tooltip>
              </TableCell>
              <TableCell><SideChip side={side} /></TableCell>
              <TableCell>{event.locationName ?? '—'}</TableCell>
              <TableCell align="right" sx={{ color: sideColor(theme, side), fontWeight: 'bold' }}>
                {formatNumber(event.price, 2)}
              </TableCell>
              <TableCell align="right" sx={{ color: 'text.secondary' }}>
                {change === null ? 'New order' : `${change > 0 ? '+' : ''}${formatNumber(change, 2)}`}
              </TableCell>
              <TableCell sx={{ fontWeight: 'bold' }}>{mine ? 'You' : ''}</TableCell>
            </TableRow>
          );
        })}
      </CompactTable>
    </Box>
  );
}

function CompactTable(props: {
  head: string[];
  rightAligned: number[];
  sticky?: boolean;
  children: ReactNode;
}) {
  return (
    <Table size="small" stickyHeader={props.sticky} sx={{ width: 'auto', whiteSpace: 'nowrap' }}>
      <TableHead>
        <TableRow>
          {props.head.map((label, index) => (
            <TableCell key={index} align={props.rightAligned.includes(index) ? 'right' : 'left'}>
              {label}
            </TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>{props.children}</TableBody>
    </Table>
  );
}
