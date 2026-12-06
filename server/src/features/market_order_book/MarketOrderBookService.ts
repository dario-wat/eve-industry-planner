import { Service } from 'typedi';
import { Op, QueryTypes } from 'sequelize';
import { chunk } from 'underscore';
import EsiQueryService from '../../core/esi/EsiQueryService';
import {
  JITA,
  JITA_4_4,
  PERIMETER,
  PERIMETER_MARKET_STRUCTURES,
  THE_FORGE,
} from '../../const/IDs';
import { requireSequelize } from '../../lib/db';
import { DAY_MS } from '../../lib/time';
import { MarketHistorySummary } from '../market_history/MarketHistorySummary';
import {
  CANDIDATE_MIN_DAYS_TRADED,
  CANDIDATE_MIN_MEDIAN_DAILY_ISK,
  CANDIDATE_WINDOW_DAYS,
} from '../market_history/candidates';
import {
  OpenOrder,
  OrderBookEvent,
  OrderBookEventKind,
  diffOrderBook,
} from './diffOrderBook';
import { closeEvidence } from './closeEvidence';
import {
  CANCELLED_SCORE,
  CLOSE_RULE_VERSION,
  FILLED_SCORE,
  TypeVolume,
  scoreClose,
} from './closeScore';
import {
  DAILY_UPSERT_SQL,
  DailyTradeRow,
  ROLLUP_OUTCOME_ADD,
  ROLLUP_OUTCOME_COLUMNS,
  ROLLUP_OUTCOME_SELECT,
  dailyTradeRows,
} from './tradeDailyRollup';
import {
  OrderBookSnapshot,
  RegionOrderBookProgress,
  genxConsistentOrderBook,
} from './orderBookFetch';
import {
  CloseRecord,
  OpenOrderRow,
  QuoteRow,
  TopRow,
  asNumber,
  bookEntryFromEsi,
  closeRow,
  eventRow,
  openOrderFromRow,
  openOrderRow,
  quoteFromRow,
  quoteRow,
  topChangeRow,
  topFromRow,
} from './orderBookRows';
import { genTypeVolumes } from './typeVolumes';
import { MarketOrderClose, MarketOrderCloseStatus } from './MarketOrderClose';
import { MarketOrderEvent } from './MarketOrderEvent';
import { MarketOrderOpen } from './MarketOrderOpen';
import { MarketQuote } from './MarketQuote';
import { BookQuote, bookQuotes, changedQuotes, quoteKey } from './bookQuotes';
import { BookTop, TopChange, bookTops, topChanges, topKey } from './bookTops';
import { MarketTopChange } from './MarketTopChange';
import { MarketTradeDaily } from './MarketTradeDaily';

/**
 * Player structures whose orders are not owned by the regional diff.
 * Their buy orders stay as stored until a structure fetch updates them.
 */
const STRUCTURE_LOCATION_IDS = new Set<number>(PERIMETER_MARKET_STRUCTURES);

/** Can dock at both Perimeter structures. Her token is refreshed on use. */
const TRADING_LADY = 1688205171;

/** Rows per insert, so one statement does not carry the whole book. */
const WRITE_CHUNK = 1000;
const READ_CHUNK = 50_000;

const EVENT_RETENTION_DAYS = 30;
const CLOSE_RETENTION_DAYS = 365;
const TOP_CHANGE_RETENTION_DAYS = 90;
/** Per run and table. A run adds far fewer, so this keeps up. */
const PRUNE_ROWS = 10_000;

const EVENT_KINDS: readonly OrderBookEventKind[] = [
  'appeared',
  'traded',
  'repriced',
  'expired',
  'immediate',
  'ambiguous',
];

type StoredBook = {
  orders: OpenOrder[];
  /** Newest observed_at per book, keyed by bookIdOf. */
  changedAt: Map<number, Date>;
};

type OrderBookChanges = {
  events: OrderBookEvent[];
  inserted: OpenOrder[];
  updated: OpenOrder[];
  deletedIds: number[];
  closes: CloseRecord[];
  reappearedIds: number[];
  quotes: BookQuote[];
  topChanges: TopChange[];
};

export type StructureOrderBookFetch = {
  locationId: number;
  fetchedOrders: number;
  error: string | null;
  openOrdersInserted: number;
  openOrdersUpdated: number;
  openOrdersDeleted: number;
  eventCounts: Record<OrderBookEventKind, number>;
};

export type RegionOrderBookSyncResult = {
  regionId: number;
  fetchedOrders: number;
  keptOrders: number;
  structureFetches: StructureOrderBookFetch[];
  /** Last-Modified of the region book. */
  snapshotAt: string | null;
  /** Books fetched again because their pages came from different snapshots. */
  mixedSnapshots: number;
  /** Time spent waiting for ESI's refresh before pulling. */
  refreshWaitMs: number;
  pageRetries: number;
  dailyRowsWritten: number;
  quoteTypes: number;
  quotesWritten: number;
  topChangesWritten: number;
  eventsWritten: number;
  closesOpened: number;
  closesReappeared: number;
  eventsPruned: number;
  closesPruned: number;
  topChangesPruned: number;
  openOrdersInserted: number;
  openOrdersUpdated: number;
  openOrdersDeleted: number;
  eventCounts: Record<OrderBookEventKind, number>;
  observedAt: string;
};

@Service()
export default class MarketOrderBookService {
  constructor(private readonly esiQueryService: EsiQueryService) {}

  /**
   * Every public order in the region.
   * Pages run a few at a time. A failed page aborts the pull.
   */
  public async genxRegionOrderBook(
    regionId: number,
    onProgress?: (progress: RegionOrderBookProgress) => void,
  ): Promise<OrderBookSnapshot> {
    return await genxConsistentOrderBook(
      `Region ${regionId} order book`,
      (page) => this.esiQueryService.genxRegionMarketOrders(regionId, { page }),
      // Not a bare map: the index would be passed as systemId.
      (order) => bookEntryFromEsi(order),
      onProgress,
    );
  }

  /**
   * Every order in one structure, as Trading Lady.
   * Pages run a few at a time. A failed page aborts this structure.
   */
  public async genxStructureOrderBook(
    structureId: number,
    onProgress?: (progress: RegionOrderBookProgress) => void,
  ): Promise<OrderBookSnapshot> {
    return await genxConsistentOrderBook(
      `Structure ${structureId} order book`,
      (page) => this.esiQueryService.genxStructureMarketOrders(
        TRADING_LADY,
        structureId,
        page,
      ),
      // Structure orders omit system_id. Both structures are in Perimeter.
      (order) => bookEntryFromEsi(order, order.system_id ?? PERIMETER),
      onProgress,
    );
  }

  /**
   * Fetch The Forge book and both Perimeter structure books, keep Jita and the
   * structures, then write the events, closes, daily trade rollup, changed
   * candidate quotes and tops, and open-order changes.
   * A structure that failed to fetch keeps its previous orders and gets no quotes.
   * A failed region fetch writes nothing.
   */
  public async genxSyncRegionOrderBook(
    onProgress?: (progress: RegionOrderBookProgress) => void,
  ): Promise<RegionOrderBookSyncResult> {
    const regionId = THE_FORGE;
    const region = await this.genxRegionOrderBook(regionId, onProgress);
    const fetched = region.orders;
    let mixedSnapshots = region.mixedAttempts;
    let refreshWaitMs = region.refreshWaitMs;
    let pageRetries = region.pageRetries;
    const structureBooks: { locationId: number; orders: OpenOrder[] }[] = [];
    const structureFetches: StructureOrderBookFetch[] = [];
    for (const locationId of STRUCTURE_LOCATION_IDS) {
      try {
        const book = await this.genxStructureOrderBook(locationId, onProgress);
        structureBooks.push({ locationId, orders: book.orders });
        mixedSnapshots += book.mixedAttempts;
        refreshWaitMs += book.refreshWaitMs;
        pageRetries += book.pageRetries;
      } catch (error) {
        structureFetches.push(structureFetch(
          locationId,
          0,
          error instanceof Error ? error.message : String(error),
        ));
      }
    }

    // MySQL DATETIME has no fraction and rounds, so drop it before comparing dates.
    const observedAt = new Date();
    observedAt.setMilliseconds(0);
    const { orders: stored, changedAt } = await this.genOpenOrders(regionId);
    const storedRegion = stored
      .filter((order) => !STRUCTURE_LOCATION_IDS.has(order.locationId));
    const listed = fetched.filter(isJitaStationOrder);
    const storedJita = storedRegion.filter(isJitaStationOrder);
    const regionDiff = diffOrderBook(storedJita, listed, observedAt);
    const { events, inserted, updated, deletedIds, reappearedIds } = regionDiff;
    // Orders absent once are still open; leaving them out would log a false undercut when they
    // are listed again.
    const topBook: OpenOrder[] = [...listed, ...regionDiff.missed];
    const closes: CloseRecord[] = closeEvidence(storedJita, listed, regionDiff)
      .map((evidence) => ({ evidence, bookChangedAt: changedAt.get(REGION_BOOK) ?? null }));
    // Stored before the book was limited to Jita: removed without counting as closes.
    deletedIds.push(...storedRegion
      .filter((order) => !isJitaStationOrder(order))
      .map((order) => order.orderId));

    for (const book of structureBooks) {
      const storedHere = stored.filter((order) => order.locationId === book.locationId);
      const diff = diffOrderBook(storedHere, book.orders, observedAt);
      events.push(...diff.events);
      inserted.push(...diff.inserted);
      updated.push(...diff.updated);
      deletedIds.push(...diff.deletedIds);
      reappearedIds.push(...diff.reappearedIds);
      topBook.push(...book.orders, ...diff.missed);
      closes.push(...closeEvidence(storedHere, book.orders, diff).map((evidence) => ({
        evidence,
        bookChangedAt: changedAt.get(book.locationId) ?? null,
      })));
      structureFetches.push({
        locationId: book.locationId,
        fetchedOrders: book.orders.length,
        error: null,
        openOrdersInserted: diff.inserted.length,
        openOrdersUpdated: diff.updated.length,
        openOrdersDeleted: diff.deletedIds.length,
        eventCounts: countEvents(diff.events),
      });
    }

    const fetchedStructures = new Set(structureBooks.map((book) => book.locationId));
    topBook.push(...stored.filter((order) => STRUCTURE_LOCATION_IDS.has(order.locationId)
      && !fetchedStructures.has(order.locationId) && !order.missing));

    const dailyRows = dailyTradeRows(events);
    const typeVolumes = await genTypeVolumes(closes.map((close) => close.evidence.order.typeId));
    const quoteTypeIds = await this.genQuoteTypeIds();
    const quotes = changedQuotes(
      bookQuotes(
        [...listed, ...structureBooks.flatMap((book) => book.orders)],
        new Set(quoteTypeIds),
        [JITA_4_4, ...structureBooks.map((book) => book.locationId)],
      ),
      await this.genLastQuotes(quoteTypeIds),
    );
    const tops = topChanges(
      bookTops(topBook, new Set(quoteTypeIds), TRADING_STATIONS),
      await this.genLastTops(quoteTypeIds),
      new Set(inserted.map((order) => order.orderId)),
    );
    await this.genApplyChanges(
      regionId,
      observedAt,
      dailyRows,
      { events, inserted, updated, deletedIds, closes, reappearedIds, quotes, topChanges: tops },
      typeVolumes,
    );
    const pruned = await this.genPruneOldRows(observedAt);
    return {
      regionId,
      fetchedOrders: fetched.length,
      keptOrders: listed.length,
      structureFetches,
      snapshotAt: region.lastModified,
      mixedSnapshots,
      refreshWaitMs,
      pageRetries,
      dailyRowsWritten: dailyRows.length,
      quoteTypes: quoteTypeIds.length,
      quotesWritten: quotes.length,
      topChangesWritten: tops.length,
      eventsWritten: events.length,
      closesOpened: closes.length,
      closesReappeared: reappearedIds.length,
      ...pruned,
      openOrdersInserted: inserted.length,
      openOrdersUpdated: updated.length,
      openOrdersDeleted: deletedIds.length,
      eventCounts: countEvents(events),
      observedAt: observedAt.toISOString(),
    };
  }

  /** The previous open book stored in esi_market_order_open. */
  private async genOpenOrders(regionId: number): Promise<StoredBook> {
    const orders: OpenOrder[] = [];
    const changedAt = new Map<number, Date>();
    let afterOrderId = 0;
    for (;;) {
      const rows = await MarketOrderOpen.findAll({
        where: { region_id: regionId, order_id: { [Op.gt]: afterOrderId } },
        order: [['order_id', 'ASC']],
        limit: READ_CHUNK,
        raw: true,
      }) as unknown as OpenOrderRow[];
      if (rows.length === 0) {
        return { orders, changedAt };
      }
      for (const row of rows) {
        const order = openOrderFromRow(row);
        orders.push(order);
        const bookId = bookIdOf(order);
        const observedAt = new Date(row.observed_at);
        const newest = changedAt.get(bookId);
        if (newest === undefined || observedAt > newest) {
          changedAt.set(bookId, observedAt);
        }
      }
      afterOrderId = asNumber(rows[rows.length - 1].order_id);
    }
  }

  /**
   * Candidate types from the stored summaries. Unlike the history sync's candidate
   * list this skips the tradeable check, because the poll does not load the SDE;
   * summaries are only built for tradeable types anyway.
   */
  private async genQuoteTypeIds(): Promise<number[]> {
    const rows = await MarketHistorySummary.findAll({
      attributes: ['type_id'],
      where: {
        region_id: THE_FORGE,
        window_days: CANDIDATE_WINDOW_DAYS,
        days_traded: { [Op.gte]: CANDIDATE_MIN_DAYS_TRADED },
        median_isk: { [Op.gte]: CANDIDATE_MIN_MEDIAN_DAILY_ISK },
      },
      raw: true,
    }) as unknown as { type_id: number }[];
    return rows.map((row) => Number(row.type_id));
  }

  /** The newest written quote for each side of these types, keyed by quoteKey. */
  private async genLastQuotes(typeIds: readonly number[]): Promise<Map<string, BookQuote>> {
    const lastByKey = new Map<string, BookQuote>();
    const sequelize = requireSequelize(MarketQuote);
    const table = MarketQuote.tableName;
    for (const ids of chunk([...typeIds], WRITE_CHUNK)) {
      const rows = await sequelize.query<QuoteRow>(
        'SELECT q.type_id, q.location_id, q.is_buy, q.best_price, q.order_count, ' +
        `q.depth_1pct, q.depth_5pct FROM ${table} q JOIN (` +
        `SELECT type_id, location_id, is_buy, MAX(observed_at) AS observed_at FROM ${table} ` +
        'WHERE type_id IN (:ids) GROUP BY type_id, location_id, is_buy' +
        ') latest USING (type_id, location_id, is_buy, observed_at)',
        { replacements: { ids }, type: QueryTypes.SELECT },
      );
      for (const row of rows) {
        const quote = quoteFromRow(row);
        lastByKey.set(quoteKey(quote), quote);
      }
    }
    return lastByKey;
  }

  /** The newest written top for each side of these types at each station, keyed by topKey. */
  private async genLastTops(typeIds: readonly number[]): Promise<Map<string, BookTop>> {
    const lastByKey = new Map<string, BookTop>();
    const sequelize = requireSequelize(MarketTopChange);
    const table = MarketTopChange.tableName;
    for (const ids of chunk([...typeIds], WRITE_CHUNK)) {
      const rows = await sequelize.query<TopRow>(
        'SELECT t.type_id, t.location_id, t.is_buy, t.order_id, t.price ' +
        `FROM ${table} t JOIN (` +
        `SELECT type_id, location_id, is_buy, MAX(observed_at) AS observed_at FROM ${table} ` +
        'WHERE type_id IN (:ids) GROUP BY type_id, location_id, is_buy' +
        ') latest USING (type_id, location_id, is_buy, observed_at)',
        { replacements: { ids }, type: QueryTypes.SELECT },
      );
      for (const row of rows) {
        const top = topFromRow(row);
        lastByKey.set(topKey(top), top);
      }
    }
    return lastByKey;
  }

  private async genPruneOldRows(
    now: Date,
  ): Promise<{ eventsPruned: number; closesPruned: number; topChangesPruned: number }> {
    const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY_MS);
    const eventsPruned = await MarketOrderEvent.destroy({
      where: { observed_at: { [Op.lt]: daysAgo(EVENT_RETENTION_DAYS) } },
      limit: PRUNE_ROWS,
    });
    const closesPruned = await MarketOrderClose.destroy({
      where: { first_missed_at: { [Op.lt]: daysAgo(CLOSE_RETENTION_DAYS) } },
      limit: PRUNE_ROWS,
    });
    const topChangesPruned = await MarketTopChange.destroy({
      where: { observed_at: { [Op.lt]: daysAgo(TOP_CHANGE_RETENTION_DAYS) } },
      limit: PRUNE_ROWS,
    });
    return { eventsPruned, closesPruned, topChangesPruned };
  }

  private async genApplyChanges(
    regionId: number,
    observedAt: Date,
    dailyRows: readonly DailyTradeRow[],
    changes: OrderBookChanges,
    typeVolumes: Map<number, TypeVolume>,
  ): Promise<void> {
    const {
      events,
      inserted,
      updated,
      deletedIds,
      closes,
      reappearedIds,
      quotes,
      topChanges: tops,
    } = changes;
    const sequelize = requireSequelize(MarketOrderOpen);

    const day = observedAt.toISOString().slice(0, 10);
    const insertedRows = inserted.map((order) => openOrderRow(regionId, observedAt, order));
    const updatedRows = updated.map((order) => openOrderRow(regionId, observedAt, order));
    const eventRows = events.map((item) => eventRow(observedAt, item));
    const closeRows = closes.map((close) => {
      const row = closeRow(observedAt, close);
      const { score, reason } = scoreClose(row, typeVolumes.get(row.type_id));
      return { ...row, score, reason, rule_version: CLOSE_RULE_VERSION };
    });
    const quoteRows = quotes.map((quote) => quoteRow(observedAt, quote));
    const topRows = tops.map((top) => topChangeRow(observedAt, top));
    const resolved: [MarketOrderCloseStatus, number[], unknown][] = [
      ['reappeared', reappearedIds, null],
      ['expired', eventOrderIds(events, 'expired'), 'expired'],
      ['immediate', eventOrderIds(events, 'immediate'), 'immediate'],
      [
        'ambiguous',
        eventOrderIds(events, 'ambiguous'),
        sequelize.literal(
          `CASE WHEN score >= ${FILLED_SCORE} THEN 'filled' ` +
          `WHEN score <= ${CANCELLED_SCORE} THEN 'cancelled' ELSE 'unknown' END`,
        ),
      ],
    ];

    await sequelize.transaction(async (transaction) => {
      for (const rows of chunk(eventRows, WRITE_CHUNK)) {
        await MarketOrderEvent.bulkCreate(rows, { transaction });
      }
      for (const [status, orderIds, outcome] of resolved) {
        for (const ids of chunk(orderIds, WRITE_CHUNK)) {
          await MarketOrderClose.update(
            { status, resolved_at: observedAt, outcome },
            { where: { order_id: { [Op.in]: ids }, status: 'pending' }, transaction },
          );
        }
      }
      for (const rows of chunk(closeRows, WRITE_CHUNK)) {
        await MarketOrderClose.bulkCreate(rows, { transaction });
      }
      for (const rows of chunk([...dailyRows], WRITE_CHUNK)) {
        await sequelize.query(DAILY_UPSERT_SQL(rows.length), {
          replacements: rows.flatMap((row) => [
            day,
            row.typeId,
            row.isBuy,
            row.tradedVolume,
            row.tradedIsk,
            row.minPrice,
            row.maxPrice,
            row.fillCount,
            row.closedVolume,
            row.closedIsk,
            row.closedCount,
          ]),
          transaction,
        });
      }
      // After the event upsert, so every resolved close already has its daily row.
      await sequelize.query(
        `INSERT INTO ${MarketTradeDaily.tableName} ` +
        `(day, type_id, is_buy, ${ROLLUP_OUTCOME_COLUMNS}) ` +
        `SELECT :day, type_id, is_buy, ${ROLLUP_OUTCOME_SELECT} ` +
        `FROM ${MarketOrderClose.tableName} WHERE status = 'ambiguous' ` +
        'AND first_missed_at >= :lookback AND resolved_at = :observedAt ' +
        "AND outcome IN ('filled', 'cancelled') GROUP BY type_id, is_buy " +
        `ON DUPLICATE KEY UPDATE ${ROLLUP_OUTCOME_ADD}`,
        {
          replacements: {
            day,
            observedAt,
            lookback: new Date(observedAt.getTime() - DAY_MS),
          },
          transaction,
        },
      );
      for (const rows of chunk(quoteRows, WRITE_CHUNK)) {
        await MarketQuote.bulkCreate(rows, { transaction });
      }
      for (const rows of chunk(topRows, WRITE_CHUNK)) {
        await MarketTopChange.bulkCreate(rows, { transaction });
      }
      for (const rows of chunk(insertedRows, WRITE_CHUNK)) {
        await MarketOrderOpen.bulkCreate(rows, { transaction });
      }
      for (const rows of chunk(updatedRows, WRITE_CHUNK)) {
        await MarketOrderOpen.bulkCreate(rows, {
          transaction,
          updateOnDuplicate: [
            'region_id',
            'type_id',
            'location_id',
            'system_id',
            'is_buy',
            'price',
            'volume_remain',
            'volume_total',
            'min_volume',
            'range',
            'issued',
            'duration',
            'missing',
            'observed_at',
          ],
        });
      }
      for (const ids of chunk([...deletedIds], WRITE_CHUNK)) {
        await MarketOrderOpen.destroy({
          where: { order_id: { [Op.in]: ids } },
          transaction,
        });
      }
    });
  }
}

function eventOrderIds(
  events: readonly OrderBookEvent[],
  kind: OrderBookEventKind,
): number[] {
  return events.filter((item) => item.kind === kind).map((item) => item.orderId);
}

function structureFetch(
  locationId: number,
  fetchedOrders: number,
  error: string | null,
): StructureOrderBookFetch {
  return {
    locationId,
    fetchedOrders,
    error,
    openOrdersInserted: 0,
    openOrdersUpdated: 0,
    openOrdersDeleted: 0,
    eventCounts: countEvents([]),
  };
}

function countEvents(
  events: readonly { kind: OrderBookEventKind }[],
): Record<OrderBookEventKind, number> {
  const counts = Object.fromEntries(EVENT_KINDS.map((kind) => [kind, 0])) as Record<
    OrderBookEventKind,
    number
  >;
  for (const item of events) {
    counts[item.kind] += 1;
  }
  return counts;
}

const REGION_BOOK = 0;

const TRADING_STATIONS = [
  { locationId: JITA_4_4, systemId: JITA },
  ...PERIMETER_MARKET_STRUCTURES.map((locationId) => ({ locationId, systemId: PERIMETER })),
];

/** Each structure is fetched as its own book. Everything else is the region book. */
function bookIdOf(order: OpenOrder): number {
  return STRUCTURE_LOCATION_IDS.has(order.locationId) ? order.locationId : REGION_BOOK;
}

function isJitaStationOrder(order: OpenOrder): boolean {
  return order.systemId === JITA && !STRUCTURE_LOCATION_IDS.has(order.locationId);
}
