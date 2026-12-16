import { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Tooltip from '@mui/material/Tooltip';
import { GridColDef } from '@mui/x-data-grid';
import { DailyActionRes, OrderAction } from '@internal/shared';
import { formatIsk, formatMaybe, formatNumber, formatShare } from 'common/format';
import EveIconAndName from 'components/util/EveIconAndName';
import { profitColor, SideChip } from 'components/trade/tradeVisuals';
import { FLAG_TEXT, formatDays, reasonText } from './actionText';

const ACTION_CHIP: Record<OrderAction, { label: string; color: 'primary' | 'error' | 'default' }> = {
  reprice: { label: 'Reprice', color: 'primary' },
  cancel: { label: 'Cancel', color: 'error' },
  hold: { label: 'Hold', color: 'default' },
};

const RIGHT = { align: 'right', headerAlign: 'right' } as const;

function Muted({ children }: { children: ReactNode }) {
  return <Box component="span" sx={{ color: 'text.secondary' }}>{children}</Box>;
}

/** "now → after", or only "now" when the price does not change. */
function Change(props: { now: string; after: string | null }) {
  return props.after === null
    ? <span>{props.now}</span>
    : <span><Muted>{props.now} →</Muted> <b>{props.after}</b></span>;
}

export function dailyActionColumns(
  onCopyPrice: (price: number) => void,
): GridColDef<DailyActionRes>[] {
  return [
    {
      field: 'action',
      headerName: 'Action',
      width: 95,
      renderCell: ({ row }) => {
        const { label, color } = ACTION_CHIP[row.action];
        const cooling = row.cooldownUntil !== null && row.action === 'reprice';
        return (
          <Tooltip
            title={cooling
              ? `Changed under 5 minutes ago. Can be modified from ${new Date(row.cooldownUntil!).toLocaleTimeString()}.`
              : row.replace ? 'Cancel and place a new order: cheaper than modifying this one' : ''}
          >
            <Chip
              size="small"
              label={row.replace ? 'Replace' : label}
              color={color}
              variant={cooling ? 'outlined' : 'filled'}
            />
          </Tooltip>
        );
      },
    },
    {
      field: 'isBuy',
      headerName: 'Side',
      width: 65,
      renderCell: ({ row }) => <SideChip side={row.isBuy ? 'buy' : 'sell'} />,
    },
    {
      field: 'name',
      headerName: 'Item',
      flex: 2,
      minWidth: 220,
      renderCell: ({ row }) =>
        <EveIconAndName
          typeId={row.typeId}
          categoryId={row.categoryId}
          name={row.name}
          linkToItem
        />,
    },
    {
      field: 'price',
      headerName: 'Price',
      description: 'Your price, and the one to move to. Click the new price to copy it.',
      width: 230,
      ...RIGHT,
      renderCell: ({ row }) => {
        const { target } = row;
        return target === null
          ? formatNumber(row.price, 2)
          : (
            <span>
              <Muted>{formatNumber(row.price, 2)} → </Muted>
              <Link
                component="button"
                variant="inherit"
                underline="hover"
                sx={{ fontWeight: 'bold', verticalAlign: 'baseline' }}
                onClick={() => onCopyPrice(target.price)}
              >
                {formatNumber(target.price, 2)}
              </Link>
            </span>
          );
      },
    },
    {
      field: 'volumeRemain',
      headerName: 'Units',
      width: 80,
      ...RIGHT,
      valueFormatter: (value: number) => formatNumber(value),
    },
    {
      field: 'reason',
      headerName: 'Why',
      flex: 2,
      minWidth: 260,
      valueGetter: (_value, row) => reasonText(row),
      renderCell: ({ row, value }) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, height: '100%' }}>
          <Box
            component="span"
            title={value}
            sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {value}
          </Box>
          {row.flags.map(flag => (
            <Tooltip key={flag} title={FLAG_TEXT[flag].tooltip}>
              <Chip size="small" variant="outlined" color="warning" label={FLAG_TEXT[flag].label} />
            </Tooltip>
          ))}
        </Box>
      ),
    },
    {
      field: 'daysToFill',
      headerName: 'Fills in',
      description: 'Rough estimate: the units ahead of the order plus its own, at 10% of the side\'s daily trade over 30 days. Less trade is assumed for a sell priced well above recent sales.',
      width: 110,
      ...RIGHT,
      valueGetter: (_value, row) => row.current?.daysToFill ?? Infinity,
      renderCell: ({ row }) => (row.current === null ? '—' : (
        <Tooltip title={`${formatNumber(row.current.unitsAhead)} units ahead`
          + (row.target === null ? '' : `, ${formatNumber(row.target.unitsAhead)} after`)}
        >
          <span>
            <Change
              now={formatDays(row.current.daysToFill)}
              after={row.target && formatDays(row.target.daysToFill)}
            />
          </span>
        </Tooltip>
      )),
    },
    {
      field: 'margin',
      headerName: 'Margin',
      description: 'Profit over sell value after the fees still to pay. Buys resell at the best sell price, capped at what buyers paid on average over the last 3 days. Sells use FIFO cost.',
      width: 125,
      ...RIGHT,
      valueGetter: (_value, row) => (row.target ?? row.current)?.margin ?? null,
      renderCell: ({ row }) =>
        <Change
          now={formatMaybe(row.current?.margin ?? null, formatShare)}
          after={row.target && formatMaybe(row.target.margin, formatShare)}
        />,
    },
    {
      field: 'fee',
      headerName: 'Fee',
      width: 80,
      ...RIGHT,
      valueFormatter: (value: number | null) => formatMaybe(value, formatIsk),
    },
    {
      field: 'capital',
      headerName: 'Capital',
      description: 'Escrow of a buy order, or what the listed stock cost',
      width: 90,
      ...RIGHT,
      valueFormatter: (value: number) => formatIsk(value),
    },
    {
      field: 'gain',
      headerName: 'Gain',
      description: 'Expected ISK gained by taking the action: the change in profit, plus what the order\'s ISK would earn in your other buy orders in the days saved. Actions are ranked by this.',
      width: 95,
      ...RIGHT,
      renderCell: ({ row }) => (row.gain === null ? '—' : (
        <Box component="span" sx={{ color: profitColor(row.gain), fontWeight: 'bold' }}>
          {formatIsk(row.gain)}
        </Box>
      )),
    },
    {
      field: 'range30',
      headerName: '30/90d range',
      description: 'Where the price now sits among the daily averages of the last 30 and 90 days: 0% is the lowest, 100% the highest',
      width: 115,
      ...RIGHT,
      renderCell: ({ row }) =>
        <Muted>
          {[row.range30, row.range90]
            .map(range => formatMaybe(range, value => `${Math.round(value * 100)}%`))
            .join(' / ')}
        </Muted>,
    },
    {
      field: 'locationName',
      headerName: 'Location',
      width: 120,
      renderCell: ({ row }) => <Muted>{row.locationName ?? '—'}</Muted>,
    },
    {
      field: 'characterName',
      headerName: 'Character',
      width: 130,
    },
  ];
}
