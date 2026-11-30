/*
 * Classifies one day's vanished orders as filled, cancelled, or unknown, capped by
 * that day's ESI history, and rebuilds the day's filled and cancelled rollup.
 * Needs the day's history, so it runs after the history sync.
 *
 *   npm run reconcile-trade-daily
 *   npm run reconcile-trade-daily -- --day 2026-11-28
 */
import 'reflect-metadata';
import 'dotenv/config';

import Container from 'typedi';
import { Sequelize } from 'sequelize';
import { closedUtcDay } from '@internal/shared';
import { initDatabase } from '../loaders/initDatabase';
import TradeReconcileService from '../features/market_order_book/TradeReconcileService';
import { genxRunJob } from '../core/job/runJob';

function parseArgs(argv: string[]): { day: string } {
  let day = closedUtcDay();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--day' && /^\d{4}-\d{2}-\d{2}$/.test(argv[i + 1] ?? '')) {
      day = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run reconcile-trade-daily -- [--day YYYY-MM-DD]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { day };
}

async function run(): Promise<void> {
  const { day } = parseArgs(process.argv.slice(2));
  initDatabase();
  const sequelize = Container.get(Sequelize);
  await sequelize.authenticate();

  try {
    await genxRunJob('trade_reconcile', async () => {
      const result = await Container.get(TradeReconcileService).genxReconcileDay(day);
      console.log(JSON.stringify(result));
      return result;
    });
  } finally {
    await sequelize.close();
  }
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Aborted. ${message}`);
  process.exit(1);
});
