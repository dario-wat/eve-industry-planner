import { formatDistanceToNowStrict } from 'date-fns';
import {
  Alert,
  Box,
  MenuItem,
  TextField,
  Theme,
  Typography,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { formatNumber } from 'common/format';
import { WorkspaceFill } from 'components/util/WorkspacePage';
import { PanelLoading } from 'components/trade/tradeVisuals';
import { smallGridSx } from 'components/util/dataGridStyles';
import { gridRowTints } from 'theme/createAppTheme';
import { TradeScanState } from './useTradeScan';
import { tradeScanColumns } from './tradeScanColumns';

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
      <TextField
        label="Max drift/day %"
        value={state.maxDriftText}
        onChange={(event) => state.setMaxDriftText(event.target.value)}
        sx={{ width: 130 }}
      />
      <TextField
        label="Max flow skew ×"
        value={state.maxSkewText}
        onChange={(event) => state.setMaxSkewText(event.target.value)}
        sx={{ width: 130 }}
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

const UNSORTED_HEADER_ICONS = '& .MuiDataGrid-columnHeader:not(.MuiDataGrid-columnHeader--sorted) '
  + '.MuiDataGrid-iconButtonContainer';
const ITEM_CELL = '.MuiDataGrid-cell[data-field="name"]';

function stickyItemColumnSx(theme: Theme) {
  const tints = gridRowTints(theme.palette.mode);
  const tint = (color: string) => `linear-gradient(${color}, ${color})`;
  return {
    [`& ${ITEM_CELL}, & .MuiDataGrid-columnHeader[data-field="name"]`]: {
      position: 'sticky',
      left: 0,
      zIndex: 1,
      borderRight: `1px solid ${theme.palette.divider}`,
    },
    // Opaque, so the columns scrolling underneath don't show through the row tints.
    [`& ${ITEM_CELL}`]: { backgroundColor: 'var(--DataGrid-pinnedBackground)' },
    [`& .MuiDataGrid-row:nth-of-type(2n) ${ITEM_CELL}`]: { backgroundImage: tint(tints.stripe) },
    [`& .MuiDataGrid-row:hover ${ITEM_CELL}`]: { backgroundImage: tint(tints.hover) },
    '& .MuiDataGrid-columnHeader[data-field="name"]': {
      backgroundColor: 'var(--DataGrid-containerBackground)',
    },
  };
}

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
          columns={tradeScanColumns}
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
          // Column pinning is DataGrid Pro only, so the Item column is CSS sticky. Column
          // virtualization removes its cells once scrolled right (columnBufferPx is ignored while
          // scrolling), and the free grid can't turn off only columns. Pages are at most 100 rows.
          disableVirtualization
          sx={(theme) => ({
            ...smallGridSx,
            '& .MuiDataGrid-row': { cursor: 'pointer' },
            '& .MuiDataGrid-cell, & .MuiDataGrid-columnHeader': { px: '8px' },
            // The sort arrow only on the sorted column, not on hover, so headers keep their width.
            [UNSORTED_HEADER_ICONS]: { display: 'none' },
            ...stickyItemColumnSx(theme),
          })}
        />
      </WorkspaceFill>
    </>
  );
}
