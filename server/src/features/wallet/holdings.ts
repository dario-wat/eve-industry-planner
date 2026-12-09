import { HoldingRes } from '@internal/shared';
import { DAY_MS } from '../../lib/time';
import { Lot } from './costBasis';

export const AGE_BUCKET_DAYS = [7, 30, 90] as const;

export type HoldingCost = Omit<HoldingRes, 'name' | 'categoryId' | 'jitaBuy' | 'jitaSell'>;

/**
 * Per type with unsold lots. The oldest lots count as gone first, so up to `held` units are
 * taken from the newest lots and the rest are missing. With `held` null every lot counts as held.
 */
export function holdingCosts(
  lots: ReadonlyMap<number, readonly Lot[]>,
  held: ReadonlyMap<number, number> | null,
  now: number,
): HoldingCost[] {
  return [...lots].map(([typeId, typeLots]) => {
    const unsold = typeLots.reduce((total, lot) => total + lot.quantity, 0);
    const heldUnits = held === null ? null : held.get(typeId) ?? 0;
    let toTake = heldUnits === null ? unsold : Math.min(heldUnits, unsold);
    const units = toTake;
    let cost = 0;
    let oldestDate: string | null = null;
    const costByAge: HoldingCost['costByAge'] = [0, 0, 0, 0];
    for (let i = typeLots.length - 1; i >= 0 && toTake > 0; i--) {
      const lot = typeLots[i];
      const taken = Math.min(toTake, lot.quantity);
      const lotCost = taken * lot.unitCost;
      cost += lotCost;
      costByAge[ageBucket(lot.date, now)] += lotCost;
      oldestDate = lot.date;
      toTake -= taken;
    }
    const totalCost = typeLots.reduce((total, lot) => total + lot.quantity * lot.unitCost, 0);
    return {
      typeId,
      unsold,
      held: heldUnits,
      units,
      cost,
      oldestDate,
      costByAge,
      missingUnits: unsold - units,
      missingCost: totalCost - cost,
    };
  });
}

function ageBucket(date: string, now: number): number {
  const days = (now - Date.parse(date)) / DAY_MS;
  const bucket = AGE_BUCKET_DAYS.findIndex((limit) => days < limit);
  return bucket === -1 ? AGE_BUCKET_DAYS.length : bucket;
}
