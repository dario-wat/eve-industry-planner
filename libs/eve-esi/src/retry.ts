const RETRY_STATUSES = new Set([502, 503, 504]);

/** Retries count against ESI's error limit, so stop retrying when it runs low. */
const MIN_ERROR_LIMIT_REMAIN = 20;

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1_000, 4_000];

function shouldRetryResponse(response: Response): boolean {
  if (!RETRY_STATUSES.has(response.status)) {
    return false;
  }
  const remain = Number(response.headers.get('x-esi-error-limit-remain') ?? NaN);
  return Number.isNaN(remain) || remain >= MIN_ERROR_LIMIT_REMAIN;
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

/**
 * Wraps `fetch` so that 502/503/504 responses and network failures are retried
 * after each delay in turn. Every request this library makes is safe to repeat,
 * and request bodies are strings, so they can be sent again.
 */
export function withRetry(
  doFetch: typeof fetch,
  delaysMs: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
): typeof fetch {
  return async (input, init) => {
    for (let attempt = 0; ; attempt++) {
      const delay = delaysMs[attempt];
      let response: Response;
      try {
        response = await doFetch(input, init);
      } catch (error) {
        if (delay === undefined || !isNetworkError(error)) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      if (delay === undefined || !shouldRetryResponse(response)) {
        return response;
      }
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  };
}
