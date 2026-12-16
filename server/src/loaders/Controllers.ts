import { Express } from 'express';
import Container, { Constructable, Service } from 'typedi';
import loggedOutMiddleware from '../core/controller/loggedOutMiddleware';
import actorContextMiddleware from '../core/controller/actorContextMiddleware';
import Controller from '../core/controller/Controller';
import AccountController from '../core/account/AccountController';
import EveSdeDataController from '../core/sde/EveSdeDataController';
import HealthController from '../core/controller/HealthController';
import MaterialStationController from '../features/material_station/MaterialStationController';
import AssetsController from '../features/assets/AssetsController';
import ContractsController from '../features/contracts/ContractsController';
import PlannedProductController from '../features/planned_product/PlannedProductController';
import ProductionPlanController from '../features/production_plan/ProductionPlanController';
import EveLoginController from '../core/controller/EveLoginController';
import IndustryJobController from '../features/industry_jobs/IndustryJobController';
import WalletController from '../features/wallet/WalletController';
import MarketOrdersController from '../features/market_orders/MarketOrdersController';
import CharacterContextController from '../features/character_context/CharacterContextController';
import NetWorthController from '../features/net_worth/NetWorthController';
import MarketHistoryController from '../features/market_history/MarketHistoryController';
import TradeController from '../features/trade/TradeController';
import TradeSettingsController from '../features/trade_settings/TradeSettingsController';
import DailyActionsController from '../features/daily_actions/DailyActionsController';
import JobRunController from '../features/job_runs/JobRunController';

const LOGGED_OUT_CONTROLLERS: Constructable<Controller>[] = [
  EveLoginController,
  HealthController,
];

const LOGGED_IN_CONTROLLERS: Constructable<Controller>[] = [
  AssetsController,
  ContractsController,
  PlannedProductController,
  MaterialStationController,
  ProductionPlanController,
  AccountController,
  EveSdeDataController,
  IndustryJobController,
  WalletController,
  MarketOrdersController,
  MarketHistoryController,
  CharacterContextController,
  NetWorthController,
  TradeController,
  TradeSettingsController,
  DailyActionsController,
  JobRunController,
];

@Service()
export default class Controllers {
  public init(app: Express): void {
    app.use(actorContextMiddleware);
    for (const controller of LOGGED_OUT_CONTROLLERS) {
      Container.get(controller).init(app);
    }
    app.use(loggedOutMiddleware);
    for (const controller of LOGGED_IN_CONTROLLERS) {
      Container.get(controller).init(app);
    }
  }
}
