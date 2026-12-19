/*
 * Stores the wallet journal and wallet transactions ESI still has for every logged-in character,
 * then ties new broker fees and structure tax to the orders that paid them.
 * Net worth reads transfers from the journal.
 *
 *   npm run sync-wallets -- [--link-days <n>]
 *
 * --link-days: how far back to look for fees not linked yet (default 2). The stored book only
 * matches orders still open or closed in that window.
 */
import 'reflect-metadata';
import 'dotenv/config';

import Container from 'typedi';
import { Sequelize } from 'sequelize';
import { initDatabase } from '../loaders/initDatabase';
import WalletSyncService from '../features/wallet/WalletSyncService';
import OrderFeeLinkService from '../features/wallet/OrderFeeLinkService';
import { genxRunJob, JobFailure } from '../core/job/runJob';

const USAGE = 'Usage: npm run sync-wallets -- [--link-days <n>]';

function parseLinkDays(args: string[]): number {
  if (args.length === 0) {
    return 2;
  }
  const days = Number(args[1]);
  if (args.length !== 2 || args[0] !== '--link-days' || !Number.isInteger(days) || days < 1) {
    console.log(USAGE);
    process.exit(args.includes('--help') ? 0 : 1);
  }
  return days;
}

async function run(): Promise<void> {
  const linkDays = parseLinkDays(process.argv.slice(2));
  initDatabase();
  const sequelize = Container.get(Sequelize);
  await sequelize.authenticate();

  try {
    await genxRunJob('wallet_sync', async () => {
      const result = await Container.get(WalletSyncService).genxSyncAllWallets();
      const feeLinks = await Container.get(OrderFeeLinkService).genxLinkRecentFees(linkDays);
      console.log(
        `Stored ${result.stored.length}, failed ${result.failed.length}, ` +
        `logged out ${result.skippedLoggedOut.length}. ` +
        `Linked ${feeLinks.linked} of ${feeLinks.fees} new fees to orders.`,
      );
      const summary = { ...result, feeLinks };
      if (result.failed.length > 0) {
        throw new JobFailure(`${result.failed.length} character(s) failed`, summary);
      }
      return summary;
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
