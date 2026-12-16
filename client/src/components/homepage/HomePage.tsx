import Box from '@mui/material/Box';
import DashboardIcon from '@mui/icons-material/Dashboard';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import QueryStatsIcon from '@mui/icons-material/QueryStats';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import ScienceIcon from '@mui/icons-material/Science';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import TakeoutDiningIcon from '@mui/icons-material/TakeoutDining';
import LocalGroceryStoreIcon from '@mui/icons-material/LocalGroceryStore';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck';
import StorefrontIcon from '@mui/icons-material/Storefront';
import SleddingIcon from '@mui/icons-material/Sledding';
import SettingsIcon from '@mui/icons-material/Settings';
import ScheduleIcon from '@mui/icons-material/Schedule';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import type { } from '@mui/x-data-grid/themeAugmentation';
import { useContext, useState } from 'react';
import HomePageAppBar from 'components/homepage/HomePageAppBar';
import NavigationDrawer from 'components/homepage/NavigationDrawer';
import AssetsPage from 'components/assets/AssetsPage';
import ContractsPage from 'components/contracts/ContractsPage';
import IndustryJobsPage from 'components/industry/IndustryJobsPage';
import DashboardPage from 'components/dashboard/DashboardPage';
import { UserContext } from 'contexts/UserContext';
import EveLoginButton from './EveLoginButton';
import { useColorMode } from 'theme/ColorModeProvider';
import MarketTransactionsPage from 'components/market_transactions/MarketTransactionsPage';
import DailyActionsPage from 'components/daily_actions/DailyActionsPage';
import MarketOrdersPage from 'components/market_orders/MarketOrdersPage';
import { Route, Routes } from 'react-router-dom';
import MarketComparisonPage from 'components/market_comparison/MarketComparisonPage';
import CharactersPage from 'components/characters/CharactersPage';
import MarketHistoryPage from 'components/market_history/MarketHistoryPage';
import MarketHistoryScanPage from 'components/market_scan/MarketHistoryScanPage';
import SettingsPage from 'components/settings/SettingsPage';
import JobRunsPage from 'components/job_runs/JobRunsPage';
import NetWorthPage from 'components/net_worth/NetWorthPage';

export default function HomePage() {
  const userContext = useContext(UserContext);
  const { mode } = useColorMode();
  // Bumped when the character selection changes, so every view remounts and refetches.
  const [selectionVersion, setSelectionVersion] = useState(0);

  const routes = [
    {
      path: '/',
      label: 'Dashboard',
      icon: <DashboardIcon />,
      component: DashboardPage,
    },
    {
      path: '/industry_jobs',
      label: 'Industry Jobs',
      icon: <ScienceIcon />,
      component: IndustryJobsPage,
    },
    {
      path: '/assets',
      label: 'Assets',
      icon: <TakeoutDiningIcon />,
      component: AssetsPage,
    },
    {
      path: '/contracts',
      label: 'Contracts',
      icon: <ReceiptLongIcon />,
      component: ContractsPage,
    },
    {
      path: '/transactions',
      label: 'Transactions',
      icon: <LocalGroceryStoreIcon />,
      component: MarketTransactionsPage,
    },
    {
      path: '/market_history',
      label: 'Item',
      icon: <ShowChartIcon />,
      component: MarketHistoryPage,
    },
    {
      path: '/market_scan',
      label: 'Market Screener',
      icon: <QueryStatsIcon />,
      component: MarketHistoryScanPage,
    },
    {
      path: '/market_orders',
      label: 'Market Orders',
      icon: <StorefrontIcon />,
      component: MarketOrdersPage,
    },
    {
      path: '/daily_actions',
      label: 'Daily Actions',
      icon: <PlaylistAddCheckIcon />,
      component: DailyActionsPage,
    },
    {
      path: '/net_worth',
      label: 'Net Worth',
      icon: <AccountBalanceWalletIcon />,
      component: NetWorthPage,
    },
    {
      path: '/market_comparison',
      label: 'Market Comparison',
      icon: <CompareArrowsIcon />,
      component: MarketComparisonPage,
    },
    {
      path: '/character_settings',
      label: 'Characters',
      icon: <SleddingIcon />,
      component: CharactersPage,
    },
    {
      path: '/jobs',
      label: 'Jobs',
      icon: <ScheduleIcon />,
      component: JobRunsPage,
      footer: true,
    },
    {
      path: '/settings',
      label: 'Settings',
      icon: <SettingsIcon />,
      component: SettingsPage,
      footer: true,
    },
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
      <HomePageAppBar />
      {userContext && userContext.is_logged_in
        ?
        <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <NavigationDrawer
            routes={routes}
            onCharacterSelectionChange={() => setSelectionVersion(v => v + 1)}
          />
          <Box
            component="main"
            sx={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              p: 1,
              overflow: 'hidden',
              bgcolor: 'background.default',
              color: 'text.primary',
            }}
          >
            <Routes key={selectionVersion}>
              {routes.map((route: any) =>
                <Route
                  path={route.path}
                  key={route.path}
                  element={<route.component />} />
              )}
            </Routes>
          </Box>
        </Box>
        :
        <Box
          sx={{ flex: 1, width: 1, bgcolor: 'background.default', color: 'text.primary' }}
          display="flex"
          alignItems="center"
          justifyContent="center"
        >
          <EveLoginButton useBlack={mode === 'light'} />
        </Box>
      }
    </Box>
  );
}