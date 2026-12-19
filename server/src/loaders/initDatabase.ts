import 'dotenv/config';
import { Sequelize } from 'sequelize';
import Container from 'typedi';
import { blueprintModelDefine } from '../core/sde/models/Blueprint';
import { groupModelDefine } from '../core/sde/models/Group';
import { typeModelDefine } from '../core/sde/models/Type';
import { categoryModelDefine } from '../core/sde/models/Category';
import { stationModelDefine } from '../core/sde/models/Station';
import { marketGroupModelDefine } from '../core/sde/models/MarketGroup';
import { npcCorporationModelDefine } from '../core/sde/models/NpcCorporation';
import { solarSystemModelDefine } from '../core/sde/models/SolarSystem';
import { sdeReleaseModelDefine } from '../core/sde/models/SdeRelease';
import { plannedProductModelDefine } from '../features/planned_product/PlannedProduct';
import { materialStationModelDefine } from '../features/material_station/MaterialStation';
import { esiAccountModelDefine } from '../core/esi/models/EsiAccount';
import { esiCharacterModelDefine } from '../core/esi/models/EsiCharacter';
import { esiTokenModelDefine } from '../core/esi/models/EsiToken';
import { esiAssocsDefine } from '../core/esi/models/EsiAssocs';
import { walletTransactionModelDefine } from '../features/wallet/WalletTransaction';
import { accountModelDefine } from '../core/account/Account';
import { accountAssocsDefine } from '../core/account/AccountAssocs';
import { materialStationAssocsDefine } from '../features/material_station/MaterialStationAssocs';
import { plannedProductAssocsDefine } from '../features/planned_product/PlannedProductAssocs';
import { industryJobAssocsDefine } from '../features/industry_jobs/IndustryJobAssocs';
import { industryJobModelDefine } from '../features/industry_jobs/IndustryJob';
import { walletTransactionAssocsDefine } from '../features/wallet/WalletTransactionAssocs';
import { walletJournalEntryModelDefine } from '../features/wallet/WalletJournalEntry';
import { marketHistoryDailyModelDefine } from '../features/market_history/MarketHistoryDaily';
import { marketHistorySummaryModelDefine } from '../features/market_history/MarketHistorySummary';
import { marketOrderOpenModelDefine } from '../features/market_order_book/MarketOrderOpen';
import { marketTradeDailyModelDefine } from '../features/market_order_book/MarketTradeDaily';
import { marketOrderEventModelDefine } from '../features/market_order_book/MarketOrderEvent';
import { marketOrderCloseModelDefine } from '../features/market_order_book/MarketOrderClose';
import { marketQuoteModelDefine } from '../features/market_order_book/MarketQuote';
import { marketTopChangeModelDefine } from '../features/market_order_book/MarketTopChange';
import { tradeSettingsModelDefine } from '../features/trade_settings/TradeSettings';
import { tradeSettingsAssocsDefine } from '../features/trade_settings/TradeSettingsAssocs';
import { dailyActionModelDefine } from '../features/daily_actions/DailyAction';
import { jobRunModelDefine } from '../core/job/JobRun';
import { netWorthDailyModelDefine } from '../features/net_worth/NetWorthDaily';
import { orderFeeModelDefine } from '../features/wallet/OrderFee';

export function initDatabaseSequelize(): Sequelize {
  const useSsl = process.env.DATABASE_SSL === '1';
  const sequelize = new Sequelize(
    process.env.DATABASE_NAME!,
    process.env.DATABASE_USERNAME!,
    process.env.DATABASE_PASSWORD,
    {
      host: process.env.DATABASE_HOST!,
      port: Number(process.env.DATABASE_PORT!),
      dialect: 'mysql',
      logging: false,
      dialectOptions: useSsl
        ? {
            ssl: {
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
            },
          }
        : {},
    },
  );

  Container.set(Sequelize, sequelize);

  return sequelize;
}

// Every new model definer needs to be added here.
export function initDatabase(): void {
  const sequelize = initDatabaseSequelize();

  // Eve SDE
  typeModelDefine(sequelize);
  groupModelDefine(sequelize);
  categoryModelDefine(sequelize);
  stationModelDefine(sequelize);
  solarSystemModelDefine(sequelize);
  marketGroupModelDefine(sequelize);
  npcCorporationModelDefine(sequelize);

  blueprintModelDefine(sequelize);
  sdeReleaseModelDefine(sequelize);

  // App models (non-SDE)
  accountModelDefine(sequelize);
  plannedProductModelDefine(sequelize);
  materialStationModelDefine(sequelize);
  walletTransactionModelDefine(sequelize);
  walletJournalEntryModelDefine(sequelize);
  orderFeeModelDefine(sequelize);
  industryJobModelDefine(sequelize);
  marketHistoryDailyModelDefine(sequelize);
  marketHistorySummaryModelDefine(sequelize);
  marketOrderOpenModelDefine(sequelize);
  marketTradeDailyModelDefine(sequelize);
  marketOrderEventModelDefine(sequelize);
  marketOrderCloseModelDefine(sequelize);
  marketQuoteModelDefine(sequelize);
  marketTopChangeModelDefine(sequelize);
  jobRunModelDefine(sequelize);
  tradeSettingsModelDefine(sequelize);
  netWorthDailyModelDefine(sequelize);
  dailyActionModelDefine(sequelize);

  // Esi
  esiAccountModelDefine(sequelize);
  esiCharacterModelDefine(sequelize);
  esiTokenModelDefine(sequelize);

  // Assocs
  esiAssocsDefine();
  accountAssocsDefine();
  materialStationAssocsDefine();
  plannedProductAssocsDefine();
  industryJobAssocsDefine();
  walletTransactionAssocsDefine();
  tradeSettingsAssocsDefine();
}

// SDE models plus JobRun, so load-sde can record its runs.
export function initDatabaseForSdeScript(): void {
  const sequelize = initDatabaseSequelize();

  // Eve SDE
  typeModelDefine(sequelize);
  groupModelDefine(sequelize);
  categoryModelDefine(sequelize);
  stationModelDefine(sequelize);
  solarSystemModelDefine(sequelize);
  marketGroupModelDefine(sequelize);
  npcCorporationModelDefine(sequelize);

  blueprintModelDefine(sequelize);
  sdeReleaseModelDefine(sequelize);

  jobRunModelDefine(sequelize);
}
