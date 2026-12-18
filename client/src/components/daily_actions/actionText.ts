import { DailyActionRes, OrderActionFlag } from '@internal/shared';
import { formatShare } from 'common/format';

/** formatDays(0.4) -> "<1d", formatDays(3.26) -> "3.3d", formatDays(null) -> "never" */
export function formatDays(days: number | null): string {
  if (days === null) {
    return 'never';
  }
  if (days < 1) {
    return '<1d';
  }
  return days < 10 ? `${days.toFixed(1)}d` : `${Math.round(days)}d`;
}

/** Distance from the best competing price, as a share of it. */
function gap(action: DailyActionRes): string {
  return action.bestPrice === null
    ? '0%'
    : formatShare(Math.abs(action.price - action.bestPrice) / action.bestPrice);
}

export function reasonText(action: DailyActionRes): string {
  const fills = formatDays(action.current?.daysToFill ?? null);
  switch (action.reason) {
    case 'outbid':
      return `Outbid by ${gap(action)}, and the top still pays`;
    case 'gap_behind':
      return `On top with the next order ${gap(action)} behind`;
    case 'better_below_top':
      return 'This price below the top earns more, with few enough units ahead to fill in time';
    case 'lower_to_dip':
      return 'Makes a dip-catcher instead of a cancel: traded this low in 30 days, with a good margin';
    case 'loses_money':
      return 'Would lose money at recent sell prices';
    case 'margin_gone':
      return 'No margin left at the top price';
    case 'out_of_reach':
      return `${gap(action)} below the best, and no trade that low in 30 days`;
    case 'queue_too_long':
      return 'Traded this low, but more units are ahead than sell in its best day';
    case 'thin_dip':
      return `Waits for a dip, but would make only ${formatShare(action.current?.margin ?? 0)}`;
    case 'smaller_duplicate':
      return 'You have a larger buy order at about the same price';
    case 'on_top':
      return 'On top';
    case 'fills_in_time':
      return `Should fill where it is in about ${fills}`;
    case 'near_top':
      return `Only ${gap(action)} behind the best`;
    case 'dip_catcher':
      return 'Dip-catcher: traded this low in 30 days, and a busy day could reach it';
    case 'higher_tranche':
      return 'Higher-priced part of your stock, behind your lead order';
    case 'below_cost':
      return 'Matching the top would sell below cost';
    case 'not_worth_repricing':
      return 'Repricing would not gain enough';
    case 'not_at_sell_station':
      return 'Does not trade at your sell station';
    case 'missing_data':
      return 'Fees or a sell price are missing';
  }
}

export const FLAG_TEXT: Record<OrderActionFlag, { label: string; tooltip: string }> = {
  unlikely_to_fill: {
    label: 'Slow',
    tooltip: 'Unlikely to fill in time where it is: over 7 days for a buy, 14 for a sell',
  },
  over_committed: {
    label: 'Too much',
    tooltip: 'Your open buys plus stock would take over 30 days to sell',
  },
  nearly_filled: {
    label: 'Nearly filled',
    tooltip: 'Little is left of this order. Consider cancelling it and placing a full-size one.',
  },
  price_spiked: {
    label: 'Spiked',
    tooltip: 'Sells over 25% above its usual daily high of the last 30 days, so it may fall back',
  },
  aging_stock: {
    label: 'Old stock',
    tooltip: 'The oldest of this stock was bought over 30 days ago. Consider selling at break-even.',
  },
};
