import { CompetitionSideRes } from '@internal/shared';

/** "25m", "3.2h", "2.5d". */
export function formatHours(hours: number): string {
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  if (hours < 48) {
    return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}h`;
  }
  return `${(hours / 24).toFixed(1)}d`;
}

/** How often the top is undercut, as a short phrase. */
export function undercutCadence(stats: CompetitionSideRes): string {
  const hours = stats.hoursPerUndercut;
  if (hours === null) {
    return 'not undercut';
  }
  if (hours <= 0.25) {
    return 'every few minutes';
  }
  if (hours <= 1.5) {
    return 'about hourly';
  }
  if (hours <= 8) {
    return 'every few hours';
  }
  if (hours <= 36) {
    return 'about daily';
  }
  return 'rarely';
}

/** The record is too short for the stats to say much. */
export const MIN_COVERED_HOURS = 24;
