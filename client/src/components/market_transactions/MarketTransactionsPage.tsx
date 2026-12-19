import useAxios from 'axios-hooks';
import { useMemo, useState } from 'react';
import { addDays, isSameDay, isValid, startOfDay } from 'date-fns';
import Box from '@mui/material/Box';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import SearchIcon from '@mui/icons-material/Search';
import { DesktopDatePicker, LocalizationProvider, enUS } from '@mui/x-date-pickers';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { TransactionsPageRes } from '@internal/shared';
import { formatIsk, formatNumber } from 'common/format';
import Stat from 'components/util/Stat';
import WorkspacePage, { WorkspaceFill, WorkspaceSpinner } from 'components/util/WorkspacePage';
import { profitColor } from 'components/trade/tradeVisuals';
import AllMarketTransactionsDataGrid from './AllMarketTransactionsDataGrid';
import AggregatedTransactionsDataGrid from './AggregatedTransactionsDataGrid';
import OverallTransactionCharts from './OverallTransactionCharts';
import HoldingsPanel from './HoldingsPanel';
import { daysAgo, QUICK_RANGES, useMarketTransactionsStore } from './marketTransactionsStore';
import {
  aggregateByItem,
  FEE_LABELS,
  TransactionTotals,
  transactionTotals,
} from './transactionAggregate';

enum SelectedTab {
  TRANSACTIONS = 'TRANSACTIONS',
  AGGREGATED = 'AGGREGATED',
  OVERALL = 'OVERALL',
  HOLDINGS = 'HOLDINGS',
};

export default function MarketTransactionsPage() {
  const {
    searchText, setSearchText,
    startDate, setStartDate,
    endDate, setEndDate,
  } = useMarketTransactionsStore();
  const [selectedTab, setSelectedTab] = useState(SelectedTab.AGGREGATED);

  const params = new URLSearchParams();
  if (startDate !== null) {
    params.set('from', startDate.toISOString());
  }
  if (endDate !== null) {
    params.set('to', addDays(startOfDay(endDate), 1).toISOString());
  }
  const [{ data, loading, error }] =
    useAxios<TransactionsPageRes | null>(`/transactions_page?${params}`);

  const search = searchText.trim().toLowerCase();
  const transactions = useMemo(() => (data?.transactions ?? []).filter(t =>
    search === ''
    || t.name?.toLowerCase().includes(search)
    || (t.locationName?.toLowerCase().includes(search) ?? false)
  ), [data, search]);
  const sunkFees = useMemo(() => (data?.sunkFees ?? []).filter(f =>
    search === ''
    || f.name?.toLowerCase().includes(search)
    || (f.locationName?.toLowerCase().includes(search) ?? false)
  ), [data, search]);
  const items = useMemo(
    () => aggregateByItem(transactions, sunkFees),
    [transactions, sunkFees],
  );
  const totals = useMemo(
    () => transactionTotals(transactions, data?.fees ?? [], sunkFees, search !== ''),
    [transactions, data, sunkFees, search],
  );

  const quickRange = endDate !== null
    ? null
    : startDate === null
      ? 'all'
      : QUICK_RANGES.find(days => isSameDay(daysAgo(days), startDate)) ?? null;

  return (
    <WorkspacePage>
      <Box
        sx={{
          pb: 1.5,
          flexShrink: 0,
          display: 'flex',
          gap: 2,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <TextField
          size="small"
          placeholder="Item or location"
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          InputProps={{
            startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
          }}
          sx={{ width: 240 }}
        />
        <ToggleButtonGroup
          size="small"
          exclusive
          value={quickRange}
          onChange={(_, value: number | 'all' | null) => {
            if (value === null) {
              return;
            }
            setStartDate(value === 'all' ? null : daysAgo(value));
            setEndDate(null);
          }}
        >
          {QUICK_RANGES.map(days => <ToggleButton key={days} value={days}>{days}d</ToggleButton>)}
          <ToggleButton value="all">All</ToggleButton>
        </ToggleButtonGroup>
        <LocalizationProvider
          localeText={enUS.components.MuiLocalizationProvider.defaultProps.localeText}
          dateAdapter={AdapterDateFns}>
          <DesktopDatePicker
            label="From"
            value={startDate}
            maxDate={endDate ?? undefined}
            onChange={value => value && isValid(value) && setStartDate(startOfDay(value))}
            slotProps={{ textField: { size: 'small', sx: { width: 160 } } }}
          />
          <DesktopDatePicker
            label="To"
            value={endDate ?? startOfDay(new Date())}
            minDate={startDate ?? undefined}
            onChange={value => value && isValid(value) && setEndDate(
              isSameDay(value, new Date()) ? null : startOfDay(value),
            )}
            slotProps={{ textField: { size: 'small', sx: { width: 160 } } }}
          />
        </LocalizationProvider>
      </Box>
      {error && <Typography color="error" sx={{ pb: 1 }}>Could not load transactions.</Typography>}
      {data && <Totals totals={totals} />}
      <Tabs
        sx={{
          mb: 1,
          flexShrink: 0,
          borderBottom: 1,
          borderColor: 'divider',
        }}
        value={selectedTab}
        onChange={(_, newValue) => setSelectedTab(newValue)}
      >
        <Tab label="Aggregated" value={SelectedTab.AGGREGATED} />
        <Tab label="Transactions" value={SelectedTab.TRANSACTIONS} />
        <Tab label="Overall" value={SelectedTab.OVERALL} />
        <Tab label="Holdings" value={SelectedTab.HOLDINGS} />
      </Tabs>
      <Box sx={{ height: 4, flexShrink: 0 }}>{loading && data && <LinearProgress />}</Box>
      {selectedTab === SelectedTab.HOLDINGS
        ? <HoldingsPanel search={search} />
        : (
          <WorkspaceFill>
            {data
              ? (
                <>
                  {selectedTab === SelectedTab.AGGREGATED &&
                    <AggregatedTransactionsDataGrid items={items} />
                  }
                  {selectedTab === SelectedTab.TRANSACTIONS &&
                    <AllMarketTransactionsDataGrid transactions={transactions} />
                  }
                  {selectedTab === SelectedTab.OVERALL &&
                    <OverallTransactionCharts
                      transactions={transactions}
                      journalFees={data.fees}
                      sunkFees={sunkFees}
                      searching={search !== ''}
                      startDate={startDate}
                      endDate={endDate}
                    />
                  }
                </>
              )
              : data === null
                ? <Typography color="text.secondary">Log in to see transactions.</Typography>
                : <WorkspaceSpinner />
            }
          </WorkspaceFill>
        )}
    </WorkspacePage>
  );
}

function Totals({ totals }: { totals: TransactionTotals }) {
  return (
    <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', pb: 1.5, flexShrink: 0 }}>
      <Stat label="Trades" value={formatNumber(totals.trades)} />
      <Stat label="Sales" value={formatIsk(totals.sales)} />
      <Stat label="Purchases" value={formatIsk(totals.purchases)} />
      <Stat
        label="Fees and taxes"
        value={formatIsk(totals.fees)}
        tooltip={<>
          {totals.feesByType.map(f => (
            <div key={f.type}>{FEE_LABELS[f.type]}: {formatIsk(f.amount)}</div>
          ))}
          {totals.feesEstimated && (
            <div>
              Fees of the matching items: of their orders, where a fee could be tied to its
              order, and otherwise a share of the month's other fees by ISK traded.
            </div>
          )}
        </>}
      />
      <Stat
        label="Net profit"
        value={formatIsk(totals.netProfit)}
        color={profitColor(totals.netProfit)}
        tooltip={
          'Sales minus fees and the cost of the oldest earlier purchases, from all stored ' +
          'history, minus the fees of order units that never filled. Units with no recorded ' +
          'purchase (built, looted, bought before the history) are left out.'
        }
      />
    </Box>
  );
}
