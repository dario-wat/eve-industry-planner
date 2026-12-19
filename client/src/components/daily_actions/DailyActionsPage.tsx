import useAxios from 'axios-hooks';
import { useMemo, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import InputAdornment from '@mui/material/InputAdornment';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import { DataGrid } from '@mui/x-data-grid';
import { DailyActionRes, DailyActionsRes, OrderAction } from '@internal/shared';
import { formatIsk, formatNumber } from 'common/format';
import CopySnackbar from 'components/util/CopySnackbar';
import Stat from 'components/util/Stat';
import WorkspacePage, { WorkspaceFill } from 'components/util/WorkspacePage';
import { smallGridSx } from 'components/util/dataGridStyles';
import { dailyActionColumns } from './dailyActionColumns';
import ScorecardView from './ScorecardView';

type View = 'todo' | 'reprice' | 'cancel' | 'hold' | 'scorecard';

const VIEWS: { view: View; label: string; actions: OrderAction[] }[] = [
  { view: 'todo', label: 'To do', actions: ['reprice', 'cancel'] },
  { view: 'reprice', label: 'Reprice', actions: ['reprice'] },
  { view: 'cancel', label: 'Cancel', actions: ['cancel'] },
  { view: 'hold', label: 'Hold', actions: ['hold'] },
  { view: 'scorecard', label: 'Scorecard', actions: [] },
];
const PAGE_SIZE = 100;

export default function DailyActionsPage() {
  const [{ data, error, loading }, refetch] = useAxios<DailyActionsRes | null>(
    '/daily_actions',
    { useCache: false },
  );
  const [view, setView] = useState<View>('todo');
  const [searchText, setSearchText] = useState('');
  const [copied, setCopied] = useState(false);

  const columns = useMemo(() => dailyActionColumns((price) => {
    navigator.clipboard.writeText(String(price)).then(() => setCopied(true), () => undefined);
  }), []);

  const actions = data?.actions ?? [];
  const search = searchText.toLowerCase();
  const matching = actions.filter(action => action.name.toLowerCase().includes(search));
  const inView = (candidate: View) => {
    const shown = VIEWS.find(v => v.view === candidate)!.actions;
    return matching.filter(action => shown.includes(action.action));
  };
  const showCharacter = new Set(actions.map(action => action.characterId)).size > 1;
  const failed = data?.failedCharacters ?? [];

  return (
    <WorkspacePage>
      <Box
        sx={{
          pb: 1.5,
          flexShrink: 0,
          display: 'flex',
          gap: 3,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <TextField
          size="small"
          placeholder="Item"
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          InputProps={{
            startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
          }}
          sx={{ width: 220 }}
        />
        <Button
          size="small"
          startIcon={<RefreshIcon />}
          disabled={loading}
          onClick={() => { refetch().catch(() => undefined); }}
        >
          Refresh
        </Button>
        {data && <ActionTotals actions={actions} />}
        {data?.observedAt && (
          <Typography variant="body2" color="text.secondary">
            Book from {formatDistanceToNowStrict(new Date(data.observedAt), { addSuffix: true })}
          </Typography>
        )}
      </Box>
      {error && <Typography color="error" sx={{ pb: 1 }}>Could not load the actions.</Typography>}
      {failed.length > 0 && (
        <Typography color="warning.main" sx={{ pb: 1 }}>
          Could not read all orders or assets of {failed.join(', ')}, so this list may be incomplete.
        </Typography>
      )}
      <Tabs
        value={view}
        onChange={(_, next: View) => setView(next)}
        sx={{ mb: 1, flexShrink: 0, borderBottom: 1, borderColor: 'divider' }}
      >
        {VIEWS.map(v => (
          <Tab
            key={v.view}
            value={v.view}
            label={data && v.view !== 'scorecard'
              ? `${v.label} (${formatNumber(inView(v.view).length)})`
              : v.label}
            sx={{ textTransform: 'none' }}
          />
        ))}
      </Tabs>
      {view === 'scorecard' ? <ScorecardView search={search} /> : (
        <WorkspaceFill>
          <DataGrid
            key={view}
            autoHeight={false}
            loading={loading}
            rows={inView(view)}
            getRowId={row => row.orderId}
            columns={columns}
            columnVisibilityModel={{
              characterName: showCharacter,
              fee: view !== 'hold' && view !== 'cancel',
              gain: view !== 'hold',
            }}
            initialState={{ pagination: { paginationModel: { pageSize: PAGE_SIZE } } }}
            pageSizeOptions={[PAGE_SIZE]}
            hideFooter={inView(view).length <= PAGE_SIZE}
            disableRowSelectionOnClick
            disableColumnMenu
            sx={smallGridSx}
          />
        </WorkspaceFill>
      )}
      <CopySnackbar open={copied} onClose={() => setCopied(false)} />
    </WorkspacePage>
  );
}

function ActionTotals({ actions }: { actions: DailyActionRes[] }) {
  const sum = (action: OrderAction, value: (row: DailyActionRes) => number) =>
    actions.filter(row => row.action === action).reduce((total, row) => total + value(row), 0);
  return (
    <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
      <Stat
        label="Freed by cancels"
        value={formatIsk(sum('cancel', row => row.capital))}
        tooltip="Escrow returned if you take every cancel"
      />
      <Stat
        label="Extra escrow"
        value={formatIsk(sum('reprice', row =>
          (row.isBuy && row.target !== null
            ? (row.target.price - row.price) * row.volumeRemain
            : 0)))}
        tooltip="ISK the buy reprices would tie up on top of what is in them now"
      />
      <Stat
        label="Reprice fees"
        value={formatIsk(sum('reprice', row => row.fee ?? 0))}
        tooltip="Broker fees if you take every reprice"
      />
    </Box>
  );
}
