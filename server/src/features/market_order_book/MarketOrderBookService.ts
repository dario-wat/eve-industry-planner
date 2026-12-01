import { Service } from 'typedi';
import { range } from 'lodash';
import { Op, QueryTypes } from 'sequelize';
import { chunk } from 'underscore';
import { EsiError } from 'eve-esi';
import type { EsiMarketOrder, EsiPage } from 'eve-esi';
import EsiQueryService from '../../core/esi/EsiQueryService';
import {
  JITA,
  JITA_4_4,
  PERIMETER,
  PERIMETER_MARKET_STRUCTURES,
  THE_FORGE,
} from '../../const/IDs';
import { MarketHistorySummary } from '../market_history/MarketHistorySummary';
import {
  CANDIDATE_MIN_DAYS_TRADED,
  CANDIDATE_MIN_MEDIAN_DAILY_ISK,
  CANDIDATE_WINDOW_DAYS,
} from '../market_history/MarketHistorySummaryService';
import {
  OpenOrder,
  OrderBookEvent,
  OrderBookEventKind,
  diffOrderBook,
} from './diffOrderBook';
import { CloseEvidence, closeEvidence } from './closeEvidence';
import {
  CANCELLED_SCORE,
  CLOSE_RULE_VERSION,
  FILLED_SCORE,
  TypeVolume,
  scoreClose,
} from './closeScore';
import {
  ROLLUP_OUTCOME_ADD,
  ROLLUP_OUTCOME_COLUMNS,
  ROLLUP_OUTCOME_SELECT,
} from './TradeReconcileService';
import { genTypeVolumes } from './typeVolumes';
import { MarketOrderClose, MarketOrderCloseStatus } from './MarketOrderClose';
import { MarketOrderEvent } from './MarketOrderEvent';
import { MarketOrderOpen } from './MarketOrderOpen';
import { MarketQuote } from './MarketQuote';
import { BookQuote, bookQuotes, changedQuotes, quoteKey } from './bookQuotes';
import { BookTop, TopChange, bookTops, topChanges, topKey } from './bookTops';
import { MarketTopChange } from './MarketTopChange';
import { MarketTradeDaily } from './MarketTradeDaily';

/** How many region-book pages to request at once. */
const REGION_ORDER_PAGE_CONCURRENCY = 8;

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

const SNAPSHOT_ATTEMPTS = 3;
/**
 * A pull that would cross ESI's refresh waits for it instead. The region book
 * (~420 pages) takes 30-60 s; a structure book of a few pages takes seconds.
 */
const REFRESH_MARGIN_MAX_MS = 60_000;
const REFRESH_MARGIN_BASE_MS = 5_000;
const REFRESH_MARGIN_PER_PAGE_MS = 150;
const REFRESH_SETTLE_MS = 2_000;
const MAX_REFRESH_WAIT_MS = 5 * 60_000;
/** ESI 5xx on a single page is usually a transient timeout. */
const PAGE_ATTEMPTS = 3;
const PAGE_RETRY_BASE_MS = 1_000;

const EVENT_RETENTION_DAYS = 30;
const CLOSE_RETENTION_DAYS = 365;
const TOP_CHANGE_RETENTION_DAYS = 90;
/** Per run and table. A run adds far fewer, so this keeps up. */
const PRUNE_ROWS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

// VALUES() rather than a row alias so the TiDB fallback accepts it too.
// LEAST/GREATEST return NULL if either side is NULL, hence the COALESCE pairs.
const DAILY_UPSERT_SQL = (rowCount: number): string =>
  `INSERT INTO ${MarketTradeDaily.tableName} (day, type_id, is_buy, ` +
  'traded_volume, traded_isk, min_price, max_price, fill_count, ' +
  'closed_volume, closed_isk, closed_count) VALUES ' +
  Array.from({ length: rowCount }, () => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ') +
  ' ON DUPLICATE KEY UPDATE ' +
  'traded_volume = traded_volume + VALUES(traded_volume), ' +
  'traded_isk = traded_isk + VALUES(traded_isk), ' +
  'min_price = LEAST(COALESCE(min_price, VALUES(min_price)), ' +
  'COALESCE(VALUES(min_price), min_price)), ' +
  'max_price = GREATEST(COALESCE(max_price, VALUES(max_price)), ' +
  'COALESCE(VALUES(max_price), max_price)), ' +
  'fill_count = fill_count + VALUES(fill_count), ' +
  'closed_volume = closed_volume + VALUES(closed_volume), ' +
  'closed_isk = closed_isk + VALUES(closed_isk), ' +
  'closed_count = closed_count + VALUES(closed_count)';

const EVENT_KINDS: readonly OrderBookEventKind[] = [
  'appeared',
  'traded',
  'repriced',
  'expired',
  'immediate',
  'ambiguous',
];

export type RegionOrderBookProgress = {
  completedPages: number;
  totalPages: number;
  orders: number;
  elapsedMs: number;
};

type OrderBookSnapshot = {
  orders: OpenOrder[];
  lastModified: string | null;
  mixedAttempts: number;
  refreshWaitMs: number;
  pageRetries: number;
};

type StoredBook = {
  orders: OpenOrder[];
  /** Newest observed_at per book, keyed by bookIdOf. */
  changedAt: Map<number, Date>;
};

type CloseRecord = { evidence: CloseEvidence; bookChangedAt: Date | null };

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
    return await this.genxConsistentOrderBook(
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
    return await this.genxConsistentOrderBook(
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

  /**
   * ESI can rebuild the book while its pages are being read, which makes orders
   * that moved between pages look absent, or makes the last pages disappear.
   * Such a pull is thrown away and repeated. A pull that would start just before
   * a rebuild waits for it.
   */
  private async genxConsistentOrderBook(
    description: string,
    fetchPage: (page: number) => Promise<EsiPage<EsiMarketOrder>>,
    toEntry: (order: EsiMarketOrder) => OpenOrder,
    onProgress?: (progress: RegionOrderBookProgress) => void,
  ): Promise<OrderBookSnapshot> {
    let pageRetries = 0;
    const fetchWithRetry = async (page: number): Promise<EsiPage<EsiMarketOrder>> => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await fetchPage(page);
        } catch (error) {
          if (!(error instanceof EsiError) || error.status < 500 || attempt >= PAGE_ATTEMPTS) {
            throw error;
          }
          pageRetries += 1;
          await sleep(PAGE_RETRY_BASE_MS * attempt);
        }
      }
    };

    const probe = await fetchWithRetry(1);
    let refreshWaitMs = 0;
    const margin = Math.min(
      REFRESH_MARGIN_MAX_MS,
      REFRESH_MARGIN_BASE_MS + probe.pages * REFRESH_MARGIN_PER_PAGE_MS,
    );
    if (probe.expiresInMs !== null && probe.expiresInMs < margin) {
      refreshWaitMs = Math.min(
        Math.max(0, probe.expiresInMs) + REFRESH_SETTLE_MS,
        MAX_REFRESH_WAIT_MS,
      );
      await sleep(refreshWaitMs);
    }

    for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt += 1) {
      const seen = new Set<string | null>();
      let pageGone = false;
      const orders = await this.genxPagedOrderBook(
        description,
        async (page) => {
          try {
            const result = await fetchWithRetry(page);
            seen.add(result.lastModified);
            return result;
          } catch (error) {
            if (page > 1 && error instanceof EsiError && error.status === 404) {
              pageGone = true;
              return { data: [], pages: 1, lastModified: null, expiresInMs: null };
            }
            throw error;
          }
        },
        toEntry,
        onProgress,
      );
      if (!pageGone && seen.size === 1) {
        return {
          orders,
          lastModified: [...seen][0],
          mixedAttempts: attempt,
          refreshWaitMs,
          pageRetries,
        };
      }
    }
    throw new Error(
      `${description} mixed snapshots in all ${SNAPSHOT_ATTEMPTS} attempts`,
    );
  }

  private async genxPagedOrderBook(
    description: string,
    fetchPage: (page: number) => Promise<EsiPage<EsiMarketOrder>>,
    toEntry: (order: EsiMarketOrder) => OpenOrder,
    onProgress?: (progress: RegionOrderBookProgress) => void,
  ): Promise<OpenOrder[]> {
    const startedAt = Date.now();
    let first;
    try {
      first = await fetchPage(1);
    } catch (error) {
      throw new Error(
        `${description} page 1 failed: ${pageErrorMessage(error)}`,
      );
    }

    const totalPages = first.pages;
    if (!Number.isInteger(totalPages) || totalPages < 1) {
      throw new Error(`${description} page 1 returned no page count`);
    }

    const byPage: OpenOrder[][] = new Array(totalPages);
    byPage[0] = first.data.map(toEntry);
    let completedPages = 1;
    let orderCount = first.data.length;
    const report = (): void => {
      onProgress?.({
        completedPages,
        totalPages,
        orders: orderCount,
        elapsedMs: Date.now() - startedAt,
      });
    };
    report();

    if (totalPages === 1) {
      return byPage[0];
    }

    const pages = range(2, totalPages + 1);
    let nextIndex = 0;
    let failedPage: number | null = null;
    let failure: unknown = null;

    const worker = async (): Promise<void> => {
      while (failure === null) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= pages.length) {
          return;
        }
        const page = pages[index];
        try {
          const result = await fetchPage(page);
          if (failure !== null) {
            return;
          }
          byPage[page - 1] = result.data.map(toEntry);
          completedPages += 1;
          orderCount += result.data.length;
          report();
        } catch (error) {
          if (failure === null) {
            failedPage = page;
            failure = error;
          }
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(REGION_ORDER_PAGE_CONCURRENCY, pages.length) },
        () => worker(),
      ),
    );

    if (failure !== null) {
      throw new Error(
        `${description} page ${failedPage} failed: ${pageErrorMessage(failure)}`,
      );
    }

    return byPage.flat();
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
    const sequelize = MarketQuote.sequelize;
    if (sequelize === undefined) {
      throw new Error('Market quote model is not initialized');
    }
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
    const sequelize = MarketTopChange.sequelize;
    if (sequelize === undefined) {
      throw new Error('Market top change model is not initialized');
    }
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
    const sequelize = MarketOrderOpen.sequelize;
    if (sequelize === undefined) {
      throw new Error('Market order models are not initialized');
    }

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

function eventRow(observedAt: Date, item: OrderBookEvent) {
  return {
    observed_at: observedAt,
    kind: item.kind,
    order_id: item.orderId,
    type_id: item.typeId,
    location_id: item.locationId,
    is_buy: item.isBuy,
    price: item.price,
    previous_price: item.previousPrice,
    volume_remain: item.volumeRemain,
    previous_volume_remain: item.previousVolumeRemain,
    volume_delta: item.volumeDelta,
  };
}

function closeRow(firstMissedAt: Date, { evidence, bookChangedAt }: CloseRecord) {
  const { order, survivor, relist } = evidence;
  return {
    order_id: order.orderId,
    first_missed_at: firstMissedAt,
    status: 'pending',
    book_changed_at: bookChangedAt,
    type_id: order.typeId,
    location_id: order.locationId,
    is_buy: order.isBuy,
    price: order.price,
    volume_remain: order.volumeRemain,
    volume_total: order.volumeTotal,
    min_volume: order.minVolume,
    range: order.range,
    issued: new Date(order.issued),
    duration: order.duration,
    better_orders_before: evidence.betterOrdersBefore,
    better_volume_before: evidence.betterVolumeBefore,
    best_price_after: evidence.bestPriceAfter,
    best_opposite_price_after: evidence.bestOppositePriceAfter,
    survivor_order_id: survivor?.orderId ?? null,
    survivor_price: survivor?.price ?? null,
    relist_order_id: relist?.orderId ?? null,
    relist_price: relist?.price ?? null,
    relist_volume: relist?.volumeTotal ?? null,
    poll_traded_volume: evidence.pollTradedVolume,
    nearest_traded_price: evidence.nearestTradedPrice,
    poll_missed_count: evidence.pollMissedCount,
  };
}

function quoteRow(observedAt: Date, quote: BookQuote) {
  return {
    type_id: quote.typeId,
    location_id: quote.locationId,
    is_buy: quote.isBuy,
    observed_at: observedAt,
    best_price: quote.bestPrice,
    order_count: quote.orderCount,
    depth_1pct: quote.depth1Pct,
    depth_5pct: quote.depth5Pct,
  };
}

type QuoteRow = {
  type_id: number;
  location_id: number | string;
  is_buy: boolean | number;
  best_price: number | null;
  order_count: number;
  depth_1pct: number | string;
  depth_5pct: number | string;
};

function quoteFromRow(row: QuoteRow): BookQuote {
  return {
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    isBuy: Boolean(row.is_buy),
    bestPrice: row.best_price === null ? null : Number(row.best_price),
    orderCount: row.order_count,
    depth1Pct: asNumber(row.depth_1pct),
    depth5Pct: asNumber(row.depth_5pct),
  };
}

function topChangeRow(observedAt: Date, top: TopChange) {
  return {
    type_id: top.typeId,
    location_id: top.locationId,
    is_buy: top.isBuy,
    observed_at: observedAt,
    order_id: top.orderId,
    price: top.price,
    cause: top.cause,
  };
}

type TopRow = {
  type_id: number;
  location_id: number | string;
  is_buy: boolean | number;
  order_id: number | string | null;
  price: number | null;
};

function topFromRow(row: TopRow): BookTop {
  return {
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    isBuy: Boolean(row.is_buy),
    orderId: row.order_id === null ? null : asNumber(row.order_id),
    price: row.price === null ? null : Number(row.price),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pageErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

type OpenOrderRow = {
  order_id: number | string;
  type_id: number;
  location_id: number | string;
  system_id: number;
  is_buy: boolean | number;
  price: number;
  volume_remain: number | string;
  volume_total: number | string;
  min_volume: number | string;
  range: string;
  issued: Date | string;
  duration: number;
  missing: boolean | number | null;
  observed_at: Date | string;
};

function bookEntryFromEsi(
  order: EsiMarketOrder,
  systemId: number | undefined = order.system_id,
): OpenOrder {
  if (
    systemId === undefined
    || order.min_volume === undefined
    || order.is_buy_order === undefined
  ) {
    const missing = [
      systemId === undefined ? 'system_id' : '',
      order.min_volume === undefined ? 'min_volume' : '',
      order.is_buy_order === undefined ? 'is_buy_order' : '',
    ].filter((field) => field !== '').join(', ');
    throw new Error(`Order ${order.order_id} is missing ${missing}`);
  }
  return {
    orderId: order.order_id,
    typeId: order.type_id,
    locationId: order.location_id,
    systemId,
    isBuy: order.is_buy_order,
    price: order.price,
    volumeRemain: order.volume_remain,
    volumeTotal: order.volume_total,
    minVolume: order.min_volume,
    range: internRange(order.range),
    issued: issuedMs(order.issued),
    duration: order.duration,
    missing: false,
  };
}

function openOrderRow(regionId: number, observedAt: Date, order: OpenOrder) {
  return {
    order_id: order.orderId,
    region_id: regionId,
    type_id: order.typeId,
    location_id: order.locationId,
    system_id: order.systemId,
    is_buy: order.isBuy,
    price: order.price,
    volume_remain: order.volumeRemain,
    volume_total: order.volumeTotal,
    min_volume: order.minVolume,
    range: order.range,
    issued: new Date(order.issued),
    duration: order.duration,
    missing: order.missing,
    observed_at: observedAt,
  };
}

function openOrderFromRow(row: OpenOrderRow): OpenOrder {
  return {
    orderId: asNumber(row.order_id),
    typeId: row.type_id,
    locationId: asNumber(row.location_id),
    systemId: row.system_id,
    isBuy: Boolean(row.is_buy),
    price: row.price,
    volumeRemain: asNumber(row.volume_remain),
    volumeTotal: asNumber(row.volume_total),
    minVolume: asNumber(row.min_volume),
    range: internRange(row.range),
    issued: issuedMs(row.issued),
    duration: row.duration,
    missing: Boolean(row.missing),
  };
}

function asNumber(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number, received ${String(value)}`);
  }
  return parsed;
}

function issuedMs(value: Date | string): number {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Bad issued time: ${String(value)}`);
  }
  return parsed;
}

const RANGES = new Map<string, string>();

/** Every parsed order gets its own copy of a range string; a book has only a few values. */
function internRange(range: string): string {
  const known = RANGES.get(range);
  if (known !== undefined) {
    return known;
  }
  RANGES.set(range, range);
  return range;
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

type DailyTradeRow = {
  typeId: number;
  isBuy: boolean;
  tradedVolume: number;
  tradedIsk: number;
  minPrice: number | null;
  maxPrice: number | null;
  fillCount: number;
  closedVolume: number;
  closedIsk: number;
  closedCount: number;
};

/** Leftover volume on expired orders is not counted anywhere. */
function dailyTradeRows(events: readonly OrderBookEvent[]): DailyTradeRow[] {
  const byKey = new Map<string, DailyTradeRow>();
  for (const item of events) {
    if (item.kind !== 'traded' && item.kind !== 'ambiguous') {
      continue;
    }
    const key = `${item.typeId}:${item.isBuy ? 1 : 0}`;
    let row = byKey.get(key);
    if (row === undefined) {
      row = {
        typeId: item.typeId,
        isBuy: item.isBuy,
        tradedVolume: 0,
        tradedIsk: 0,
        minPrice: null,
        maxPrice: null,
        fillCount: 0,
        closedVolume: 0,
        closedIsk: 0,
        closedCount: 0,
      };
      byKey.set(key, row);
    }
    if (item.kind === 'traded') {
      const volume = item.volumeDelta ?? 0;
      row.tradedVolume += volume;
      row.tradedIsk += volume * item.price;
      row.minPrice = row.minPrice === null ? item.price : Math.min(row.minPrice, item.price);
      row.maxPrice = row.maxPrice === null ? item.price : Math.max(row.maxPrice, item.price);
      row.fillCount += 1;
    } else {
      row.closedVolume += item.volumeRemain;
      row.closedIsk += item.volumeRemain * item.price;
      row.closedCount += 1;
    }
  }
  return [...byKey.values()];
}
