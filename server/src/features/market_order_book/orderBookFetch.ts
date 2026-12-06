import { range } from 'lodash';
import { EsiError } from 'eve-esi';
import type { EsiMarketOrder, EsiPage } from 'eve-esi';
import { sleep } from '../../lib/time';
import { OpenOrder } from './diffOrderBook';

/** How many region-book pages to request at once. */
const REGION_ORDER_PAGE_CONCURRENCY = 8;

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

export type RegionOrderBookProgress = {
  completedPages: number;
  totalPages: number;
  orders: number;
  elapsedMs: number;
};

export type OrderBookSnapshot = {
  orders: OpenOrder[];
  lastModified: string | null;
  mixedAttempts: number;
  refreshWaitMs: number;
  pageRetries: number;
};

/**
 * ESI can rebuild the book while its pages are being read, which makes orders
 * that moved between pages look absent, or makes the last pages disappear.
 * Such a pull is thrown away and repeated. A pull that would start just before
 * a rebuild waits for it.
 */
export async function genxConsistentOrderBook(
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
    const orders = await genxPagedOrderBook(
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

async function genxPagedOrderBook(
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

function pageErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
