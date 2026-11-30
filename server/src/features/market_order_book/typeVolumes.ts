import { Op } from 'sequelize';
import { chunk } from 'underscore';
import { THE_FORGE } from '../../const/IDs';
import { MarketHistorySummary } from '../market_history/MarketHistorySummary';
import { TypeVolume } from './closeScore';

const SCORE_WINDOW_DAYS = 30;
const READ_CHUNK = 1000;

/** 30-day median units and price per type, for scoring closes. */
export async function genTypeVolumes(
  typeIds: readonly number[],
): Promise<Map<number, TypeVolume>> {
  const volumes = new Map<number, TypeVolume>();
  for (const ids of chunk([...new Set(typeIds)], READ_CHUNK)) {
    const rows = await MarketHistorySummary.findAll({
      attributes: ['type_id', 'median_units', 'median_price'],
      where: { region_id: THE_FORGE, window_days: SCORE_WINDOW_DAYS, type_id: { [Op.in]: ids } },
      raw: true,
    }) as unknown as {
      type_id: number;
      median_units: number | string | null;
      median_price: number | string | null;
    }[];
    for (const row of rows) {
      volumes.set(row.type_id, {
        medianUnits: Number(row.median_units ?? 0),
        medianPrice: row.median_price === null ? null : Number(row.median_price),
      });
    }
  }
  return volumes;
}
