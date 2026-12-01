import { Service } from 'typedi';
import { fn, col } from 'sequelize';
import { chunk } from 'underscore';
import { EsiError } from 'eve-esi';
import { THE_FORGE } from '../../const/IDs';
import EveSdeData from '../../core/sde/EveSdeData';
import EsiQueryService from '../../core/esi/EsiQueryService';
import type { EsiMarketHistory } from 'eve-esi';
import { MarketHistoryDaily } from './MarketHistoryDaily';

const CHUNK_SIZE = 50;

export type MarketHistoryIngestProgress = {
  completedRequests: number;
  totalRequests: number;
  typesSucceeded: number;
  typesFailed: number;
  rowsUpserted: number;
  bytesFetched: number;
  elapsedMs: number;
};

export type MarketHistoryIngestOptions = {
  /**
   * Rows before this day are skipped for types that already have older history
   * stored. Null writes everything ESI returns.
   */
  writeSince: string | null;
};

export type MarketHistoryIngestResult = {
  regionId: number;
  typeCount: number;
  typesSucceeded: number;
  typesFailed: number;
  /** Tradeable in the SDE but unknown to ESI. Not counted as failures. */
  typesNotFound: number;
  rowsUpserted: number;
  failedTypeIds: number[];
  errors: { typeId: number; message: string }[];
};

@Service()
export default class MarketHistoryIngestService {
  constructor(
    private readonly sdeData: EveSdeData,
    private readonly esiQuery: EsiQueryService,
  ) {}

  public resolveTypeIds(typeIds: number[] | null): number[] {
    return typeIds === null
      ? this.sdeData.tradeableTypeIds()
      : [...new Set(typeIds)].sort((a, b) => a - b);
  }

  /** Fetches regional market history from ESI and stores the daily rows. */
  public async genIngest(
    typeIds: number[] | null = null,
    regionId: number = THE_FORGE,
    onProgress?: (progress: MarketHistoryIngestProgress) => void,
    options: MarketHistoryIngestOptions = { writeSince: null },
  ): Promise<MarketHistoryIngestResult> {
    const resolvedTypeIds = this.resolveTypeIds(typeIds);

    const result: MarketHistoryIngestResult = {
      regionId,
      typeCount: resolvedTypeIds.length,
      typesSucceeded: 0,
      typesFailed: 0,
      typesNotFound: 0,
      rowsUpserted: 0,
      failedTypeIds: [],
      errors: [],
    };

    if (resolvedTypeIds.length === 0) {
      return result;
    }

    const startedAt = Date.now();
    let completedRequests = 0;
    let bytesFetched = 0;

    const reportProgress = (): void => {
      onProgress?.({
        completedRequests,
        totalRequests: resolvedTypeIds.length,
        typesSucceeded: result.typesSucceeded,
        typesFailed: result.typesFailed,
        rowsUpserted: result.rowsUpserted,
        bytesFetched,
        elapsedMs: Date.now() - startedAt,
      });
    };

    reportProgress();

    for (const typeIdChunk of chunk(resolvedTypeIds, CHUNK_SIZE)) {
      const { writeSince } = options;
      const stored = writeSince === null
        ? new Set<number>()
        : await this.genTypesStoredBefore(regionId, typeIdChunk, writeSince);
      const chunkOutcomes = await Promise.all(typeIdChunk.map(async (typeId) => {
        try {
          const history = await this.esiQuery.genxRegionMarketHistory(
            regionId,
            typeId,
          );
          const payloadBytes = Buffer.byteLength(JSON.stringify(history), 'utf8');
          const rows = writeSince !== null && stored.has(typeId)
            ? history.filter((row) => row.date >= writeSince)
            : history;
          const rowsUpserted = await this.genUpsertHistoryRows(
            regionId,
            typeId,
            rows,
          );
          return {
            ok: true as const,
            rowsUpserted,
            payloadBytes,
          };
        } catch (error) {
          if (error instanceof EsiError && error.status === 404) {
            return { ok: false as const, notFound: true as const };
          }
          const message = error instanceof Error ? error.message : String(error);
          return {
            ok: false as const,
            notFound: false as const,
            typeId,
            message,
          };
        }
      }));

      for (const outcome of chunkOutcomes) {
        completedRequests += 1;
        if (outcome.ok) {
          result.typesSucceeded += 1;
          result.rowsUpserted += outcome.rowsUpserted;
          bytesFetched += outcome.payloadBytes;
        } else if (outcome.notFound) {
          result.typesNotFound += 1;
        } else {
          result.typesFailed += 1;
          result.failedTypeIds.push(outcome.typeId);
          result.errors.push({ typeId: outcome.typeId, message: outcome.message });
        }
      }

      reportProgress();
    }

    result.failedTypeIds.sort((a, b) => a - b);
    return result;
  }

  private async genTypesStoredBefore(
    regionId: number,
    typeIds: number[],
    day: string,
  ): Promise<Set<number>> {
    const rows = await MarketHistoryDaily.findAll({
      attributes: ['type_id', [fn('MIN', col('date')), 'first_date']],
      where: { region_id: regionId, type_id: typeIds },
      group: ['type_id'],
      raw: true,
    }) as unknown as { type_id: number; first_date: string | Date }[];
    return new Set(
      rows
        .filter((row) => isoDay(row.first_date) < day)
        .map((row) => Number(row.type_id)),
    );
  }

  private async genUpsertHistoryRows(
    regionId: number,
    typeId: number,
    history: EsiMarketHistory[],
  ): Promise<number> {
    if (history.length === 0) {
      return 0;
    }

    await MarketHistoryDaily.bulkCreate(
      history.map((row) => ({
        region_id: regionId,
        type_id: typeId,
        date: row.date,
        average: row.average,
        highest: row.highest,
        lowest: row.lowest,
        order_count: row.order_count,
        volume: row.volume,
      })),
      {
        updateOnDuplicate: [
          'average',
          'highest',
          'lowest',
          'order_count',
          'volume',
        ],
      },
    );

    return history.length;
  }
}

function isoDay(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}
