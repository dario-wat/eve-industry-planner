/*
 * Revalues past net worth snapshots' sell orders at the Jita top buy, as the snapshot job now
 * does. We never stored which items were on sale, so each character's stock (hangars plus sell
 * orders) is rolled back from today through wallet transactions and priced at the time of the
 * snapshot. Its value minus the stored assets_buy is the new sell_orders. Prints the result and
 * writes only with --write.
 *
 *   npm run backfill-net-worth-sell-orders -- --before 2026-12-16 [--write]
 *
 * --before is the first day the snapshot job stored the new valuation. Days before it are
 * rewritten. Run sync-wallets first so the stored transactions are current.
 */
import 'reflect-metadata';
import 'dotenv/config';

import Container from 'typedi';
import { Op, Sequelize } from 'sequelize';
import { addIsoDays, toIsoDay } from '@internal/shared';
import { initDatabase } from '../loaders/initDatabase';
import EsiQueryService from '../core/esi/EsiQueryService';
import { EsiCharacter } from '../core/esi/models/EsiCharacter';
import { NetWorthDaily } from '../features/net_worth/NetWorthDaily';
import { WalletTransaction } from '../features/wallet/WalletTransaction';
import { MarketQuote } from '../features/market_order_book/MarketQuote';
import { MarketHistoryDaily } from '../features/market_history/MarketHistoryDaily';
import {
  currentStock,
  pointAt,
  PricePoint,
  stockAt,
  StockMove,
} from '../features/net_worth/netWorthBackfill';
import { JITA_4_4, THE_FORGE } from '../const/IDs';

const BIL = 1e9;

type Args = { before: string; write: boolean };

function parseArgs(argv: string[]): Args {
  let before: string | undefined;
  let write = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--before' && /^\d{4}-\d{2}-\d{2}$/.test(argv[i + 1] ?? '')) {
      before = argv[i + 1];
      i += 1;
    } else if (arg === '--write') {
      write = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run backfill-net-worth-sell-orders -- --before YYYY-MM-DD [--write]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (before === undefined) {
    throw new Error('--before YYYY-MM-DD is required');
  }
  return { before, write };
}

type CharacterRows = {
  characterId: number;
  rows: NetWorthDaily[];
  stocks: Map<number, number>[];
};

async function genxCharacterRows(
  esiQuery: EsiQueryService,
  character: EsiCharacter,
  rows: NetWorthDaily[],
): Promise<CharacterRows> {
  const { characterId } = character;
  const first = rows[0].recorded_at;
  const [assets, orders, esiTransactions, storedTransactions] = await Promise.all([
    esiQuery.genxAllAssets(characterId),
    esiQuery.genxCharacterMarketOrders(characterId),
    esiQuery.genxWalletTransactions(characterId),
    WalletTransaction.findAll({
      where: { characterId, date: { [Op.gte]: first.toISOString().slice(0, 19) } },
    }),
  ]);
  const byId = new Map<number, StockMove & { personal: boolean }>();
  for (const t of [...storedTransactions, ...esiTransactions]) {
    byId.set(Number(t.transaction_id), {
      time: Date.parse(t.date),
      typeId: Number(t.type_id),
      quantity: Number(t.quantity),
      isBuy: Boolean(t.is_buy),
      personal: Boolean(t.is_personal),
    });
  }
  const moves = [...byId.values()].filter((m) => m.personal && m.time > first.getTime());
  const now = currentStock(assets, orders);
  return {
    characterId,
    rows,
    stocks: rows.map((row) => stockAt(now, moves, row.recorded_at.getTime())),
  };
}

type Prices = {
  quotes: Map<number, PricePoint[]>;
  /** Lowest traded price per type and day, for types without a quote yet. */
  history: Map<number, Map<string, number>>;
};

async function genxPrices(typeIds: number[], from: Date, to: Date): Promise<Prices> {
  const quotes = new Map<number, PricePoint[]>();
  const quoteRows = await MarketQuote.findAll({
    attributes: ['type_id', 'observed_at', 'best_price'],
    where: {
      type_id: { [Op.in]: typeIds },
      location_id: JITA_4_4,
      is_buy: true,
      observed_at: { [Op.lte]: to },
    },
    order: [['observed_at', 'ASC']],
  });
  for (const row of quoteRows) {
    const points = quotes.get(row.type_id) ?? [];
    points.push({ time: row.observed_at.getTime(), price: row.best_price });
    quotes.set(row.type_id, points);
  }
  const history = new Map<number, Map<string, number>>();
  const historyRows = await MarketHistoryDaily.findAll({
    attributes: ['type_id', 'date', 'lowest'],
    where: {
      region_id: THE_FORGE,
      type_id: { [Op.in]: typeIds },
      date: { [Op.between]: [addIsoDays(toIsoDay(from), -8), toIsoDay(to)] },
    },
  });
  for (const row of historyRows) {
    const days = history.get(row.type_id) ?? new Map<string, number>();
    days.set(row.date, row.lowest);
    history.set(row.type_id, days);
  }
  return { quotes, history };
}

/** Without a quote: the lowest trade on the latest ESI history day before the snapshot. */
function priceAt(prices: Prices, typeId: number, row: NetWorthDaily): number | undefined {
  const quote = pointAt(prices.quotes.get(typeId) ?? [], row.recorded_at.getTime());
  if (quote !== undefined) {
    return quote.price ?? 0;
  }
  const days = prices.history.get(typeId);
  for (let i = 1; i <= 7 && days !== undefined; i += 1) {
    const price = days.get(addIsoDays(row.day, -i));
    if (price !== undefined) {
      return price;
    }
  }
  return undefined;
}

async function run(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  initDatabase();
  const sequelize = Container.get(Sequelize);
  await sequelize.authenticate();
  try {
    const esiQuery = Container.get(EsiQueryService);
    const characters: CharacterRows[] = [];
    for (const character of await EsiCharacter.findAll()) {
      const rows = await NetWorthDaily.findAll({
        where: { character_id: character.characterId, day: { [Op.lt]: args.before } },
        order: [['day', 'ASC']],
      });
      if (rows.length === 0) {
        continue;
      }
      if (!(await character.isLoggedIn())) {
        throw new Error(`${character.characterName} has snapshots but is logged out`);
      }
      characters.push(await genxCharacterRows(esiQuery, character, rows));
    }
    if (characters.length === 0) {
      console.log(`No snapshots before ${args.before}.`);
      return;
    }

    const allRows = characters.flatMap((c) => c.rows);
    const times = allRows.map((row) => row.recorded_at.getTime());
    const typeIds = [...new Set(characters.flatMap((c) => c.stocks.flatMap((s) => [...s.keys()])))];
    const prices = await genxPrices(
      typeIds,
      new Date(Math.min(...times)),
      new Date(Math.max(...times)),
    );

    const updates: { row: NetWorthDaily; sellOrders: number }[] = [];
    console.log(
      'day        character   assets_buy  old_sell  stock    new_sell  unpriced  negative',
    );
    for (const { characterId, rows, stocks } of characters) {
      rows.forEach((row, i) => {
        let value = 0;
        let unpriced = 0;
        let negative = 0;
        for (const [typeId, quantity] of stocks[i]) {
          if (quantity < 0) {
            negative += 1;
            continue;
          }
          const price = priceAt(prices, typeId, row);
          if (price === undefined) {
            unpriced += quantity > 0 ? 1 : 0;
            continue;
          }
          value += price * quantity;
        }
        const sellOrders = value - row.assets_buy;
        updates.push({ row, sellOrders: Math.max(0, sellOrders) });
        const check = row.sell_orders === 0 ? '  <- check: no sell orders, should be ~0' : '';
        console.log([
          row.day,
          String(characterId).padEnd(11),
          (row.assets_buy / BIL).toFixed(2).padStart(10),
          (row.sell_orders / BIL).toFixed(2).padStart(9),
          (value / BIL).toFixed(2).padStart(7),
          (sellOrders / BIL).toFixed(2).padStart(9),
          String(unpriced).padStart(9),
          String(negative).padStart(9),
        ].join(' ') + check);
      });
    }

    if (!args.write) {
      console.log('Dry run. Pass --write to store new_sell (negatives as 0).');
      return;
    }
    await sequelize.transaction(async (transaction) => {
      for (const { row, sellOrders } of updates) {
        await row.update({ sell_orders: sellOrders }, { transaction });
      }
    });
    console.log(`Updated ${updates.length} snapshots.`);
  } finally {
    await sequelize.close();
  }
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Aborted. ${message}`);
  process.exit(1);
});
