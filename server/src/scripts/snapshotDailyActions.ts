/*
 * Saves today's (UTC) order actions for every account with a logged-in character.
 *
 *   npm run snapshot-daily-actions
 */
import 'reflect-metadata';
import 'dotenv/config';

import Container from 'typedi';
import { Sequelize } from 'sequelize';
import { initDatabase } from '../loaders/initDatabase';
import EveSdeData from '../core/sde/EveSdeData';
import { genxRunJob, JobFailure } from '../core/job/runJob';
import DailyActionsService from '../features/daily_actions/DailyActionsService';

async function run(): Promise<void> {
  if (process.argv.length > 2) {
    console.log('Usage: npm run snapshot-daily-actions');
    process.exit(process.argv.includes('--help') ? 0 : 1);
  }
  initDatabase();
  const sequelize = Container.get(Sequelize);
  await sequelize.authenticate();

  try {
    await genxRunJob('daily_actions', async () => {
      Container.set(EveSdeData, await EveSdeData.init());
      const result = await Container.get(DailyActionsService).genxSnapshotAll();
      for (const { accountId, orders, actions } of result.stored) {
        console.log(`Account ${accountId}: ${orders} orders, ${actions} actions`);
      }
      if (result.failed.length > 0) {
        throw new JobFailure(`${result.failed.length} account(s) failed`, result);
      }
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
