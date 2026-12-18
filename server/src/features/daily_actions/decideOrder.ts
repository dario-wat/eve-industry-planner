import {
  FeeRates,
  OrderAction,
  OrderActionFlag,
  OrderActionReason,
  OrderDecisionRes,
  OrderOutlookRes,
  repriceOption,
  roundTrip,
} from '@internal/shared';
import { isSamePrice } from './openOrders';
import { priceAbove, priceBelow } from './priceStep';

/** An order that takes longer than this to fill is unlikely to. */
export const HOLDING_DAYS = { buy: 7, sell: 14 } as const;
/** Share of a side's daily flow one order gets, optimistic for an order that is not tended. */
export const FLOW_SHARE = 0.1;
/** Being on top by more than this means giving away price. */
const GAP_BEHIND = 0.03;
const MIN_MARGIN = 0.01;
/** Closer to the best price than this, an ordinary day's price moves can reach the order. */
const NEAR_TOP = 0.02;
/** A buy order further from the best price than this is there on purpose, to catch a dip. */
const FAR_FROM_TOP = 0.05;
/** Waiting deep in the book only pays with a margin well above an ordinary trade's. */
const MIN_DIP_MARGIN = 0.1;
/** ISK a reprice has to gain to be worth the clicks. */
const MIN_GAIN = 1_000_000;
/** It also has to raise expected profit per day by this much. */
const MIN_IMPROVEMENT = 1.2;
/** Nobody leaves an order alone for longer, so a longer wait costs no more than this. */
const MAX_WAIT_DAYS = 30;
/** Expected daily return on ISK until the account's own orders say better. */
export const DEFAULT_RETURN_PER_DAY = 0.005;
/** A buy with this share or less of its units left, and less ISK than this, barely matters. */
const NEARLY_FILLED = { share: 0.25, capital: 100_000_000 };
/** Selling this far above the usual daily high, the price may well fall back. */
const SPIKE = 1.25;
/**
 * Share of the usual flow that still trades near a sell price this many times the recent average.
 * Measured on the candidates at Jita 4-4, 30 Nov to 15 Dec 2026.
 */
const FLOW_AT_PREMIUM: readonly (readonly [premium: number, share: number])[] = [
  [1.03, 1],
  [1.08, 0.75],
  [1.125, 0.65],
  [1.2, 0.6],
  [1.375, 0.42],
  [1.6, 0.05],
];
/**
 * Median fall of the sell price in the 14 days after a 7-day rise of at least this much. Measured
 * on candidates in The Forge, Oct 2025 to Dec 2026. Falls did not carry on, so they do not count.
 */
const FALL_AFTER_RISE: readonly (readonly [rise: number, fall: number])[] = [
  [0.1, 0.07],
  [0.05, 0.025],
];
const AGING_STOCK_DAYS = 30;
/** Open buys plus stock should sell within this many days. */
const MAX_DAYS_OF_STOCK = 30;

export type QueuedOrder = { price: number; volumeRemain: number; issued: string };

export type DecisionInput = {
  isBuy: boolean;
  price: number;
  volumeRemain: number;
  volumeTotal: number;
  issued: string;
  /** Other traders' orders on the same side, best first. */
  competing: readonly QueuedOrder[];
  /** Your other orders for the item on the same side. */
  own: readonly QueuedOrder[];
  /** The one order for the item on this side that follows the top. The rest are rungs. */
  isLead: boolean;
  /** At the order's location. */
  rates: FeeRates | null;
  /** At the sell station. */
  sellRates: FeeRates | null;
  /** Units a day traded on the order's side, and on the other side. */
  flow: number;
  exitFlow: number;
  /** Best sell price at the station, past the few units that are gone in no time. */
  bestSell: number | null;
  /** Average price buyers paid to sell orders over the last days; null with too few trades. */
  recentSellPrice: number | null;
  /** FIFO cost of a held unit. */
  unitCost: number | null;
  heldUnits: number;
  stockAgeDays: number | null;
  /** Lowest trade of the last 30 days. */
  low30: number | null;
  /** Most units sold into buy orders in one day of the last 30. */
  bestBuyDay: number;
  /** Median daily high of the last 30 days. */
  usualHigh: number | null;
  /** The last 7 days' median price against the 7 days before. */
  priceChange7: number | null;
};

/**
 * What to do with one open order that trades at the sell station. The broker fee already paid is
 * sunk, so it counts for nothing here. `returnPerDay` is what freed ISK earns elsewhere.
 */
export function decideOrder(input: DecisionInput, returnPerDay: number): OrderDecisionRes {
  const { isBuy, price, volumeRemain, competing } = input;
  const capital = volumeRemain * (isBuy ? price : input.unitCost ?? price);
  const current = outlook(input, price, unitsAhead(input, price, input.issued), 0);
  const flags = orderFlags(input, current);
  const bestPrice = competing[0]?.price ?? null;

  const decide = (action: OrderAction, reason: OrderActionReason): OrderDecisionRes => ({
    action,
    reason,
    flags,
    current,
    target: null,
    fee: null,
    replace: false,
    bestPrice,
    capital,
    gain: action === 'cancel' ? cancelGain(current, capital, returnPerDay) : null,
  });

  if (input.rates === null
    || (isBuy && (resalePrice(input) === null || input.sellRates === null))) {
    return decide('hold', 'missing_data');
  }

  const reprice = (reason: OrderActionReason, newPrice: number): OrderDecisionRes | null => {
    const option = repriceOption(input.rates!, price * volumeRemain, newPrice * volumeRemain);
    const fee = Math.min(option.modifyFee, option.replaceFee);
    const target = outlook(input, newPrice, unitsAhead(input, newPrice, null), fee);
    const gain = repriceGain(current, target, capital, returnPerDay);
    const worthIt = gain === null
      ? fillsInTimeAfter(current, target)
      : gain >= MIN_GAIN
        && target.margin !== null && target.margin >= MIN_MARGIN
        && profitPerDay(target) > Math.max(0, profitPerDay(current)) * MIN_IMPROVEMENT;
    if (!worthIt) {
      return null;
    }
    return {
      ...decide('reprice', reason),
      target,
      fee,
      replace: option.cheaper === 'replace',
      gain,
    };
  };

  const lowerToDip = (): OrderDecisionRes | null => {
    const newPrice = dipPrice(input, current);
    if (newPrice === null || input.low30 === null || input.low30 > newPrice
      || unitsAhead(input, newPrice, null) > input.bestBuyDay) {
      return null;
    }
    const option = repriceOption(input.rates!, price * volumeRemain, newPrice * volumeRemain);
    const fee = Math.min(option.modifyFee, option.replaceFee);
    const target = outlook(input, newPrice, unitsAhead(input, newPrice, null), fee);
    // Compared with cancelling, so as in cancelGain the profit at the old price does not count.
    const gain = expectedProfit(target)!;
    return gain < MIN_GAIN ? null : {
      ...decide('reprice', 'lower_to_dip'),
      target,
      fee,
      replace: option.cheaper === 'replace',
      gain,
    };
  };

  const ahead = competing.filter((other) => fillsBefore(isBuy, other, price, input.issued));
  if (ahead.length === 0) {
    const newPrice = input.isLead ? priceBehindGap(input) : null;
    const narrowed = newPrice === null ? null : reprice('gap_behind', newPrice);
    if (narrowed !== null) {
      return narrowed;
    }
  }

  if (isBuy && current.profit! <= 0) {
    return decide('cancel', 'loses_money');
  }
  if (ahead.length === 0) {
    return decide('hold', 'on_top');
  }

  const distance = Math.abs(ahead[0].price - price) / ahead[0].price;
  const tradedHere = isBuy && input.low30 !== null && input.low30 <= price;
  const queueClears = current.unitsAhead <= input.bestBuyDay;
  const catchesDips = tradedHere && queueClears
    && current.margin !== null && current.margin >= MIN_DIP_MARGIN;
  const topPrice = isBuy ? priceAbove(ahead[0].price) : priceBelow(ahead[0].price);
  // With other orders to catch the dips, the lead is free to follow the top.
  const staysDeep = catchesDips && distance > FAR_FROM_TOP && input.own.length === 0;
  const chasesTop = input.isLead && !staysDeep;
  const toTop = chasesTop ? reprice('outbid', topPrice) : null;
  const top = outlook(input, topPrice, unitsAhead(input, topPrice, null), 0);
  const topPays = top.margin !== null && top.margin >= MIN_MARGIN;
  const fillsInTime = current.daysToFill !== null
    && current.daysToFill <= HOLDING_DAYS[isBuy ? 'buy' : 'sell'];
  // An order that fills in time and gains too little at the top is not worth a small move.
  const leaveAlone = fillsInTime && topPays && toTop === null;
  const belowTop = chasesTop && !leaveAlone
    ? pricesBelowTop(input)
      .map((newPrice) => reprice('better_below_top', newPrice))
      .filter((option) => option !== null
        && option.target!.daysToFill !== null
        && option.target!.daysToFill <= HOLDING_DAYS[isBuy ? 'buy' : 'sell'])
    : [];
  const best = [toTop, ...belowTop]
    .filter((option): option is OrderDecisionRes => option !== null)
    .sort((a, b) => b.gain! - a.gain!)[0];
  if (best !== undefined) {
    return best;
  }
  if (fillsInTime) {
    return decide('hold', 'fills_in_time');
  }
  if (isBuy) {
    if (catchesDips) {
      return decide('hold', 'dip_catcher');
    }
    const marginGone = input.isLead && !topPays;
    if (!marginGone && distance <= NEAR_TOP) {
      return decide('hold', 'near_top');
    }
    const lowered = lowerToDip();
    if (lowered !== null) {
      return lowered;
    }
    if (marginGone) {
      return decide('cancel', 'margin_gone');
    }
    if (!tradedHere) {
      return decide('cancel', 'out_of_reach');
    }
    return decide('cancel', queueClears ? 'thin_dip' : 'queue_too_long');
  }
  if (!input.isLead) {
    return decide('hold', 'higher_tranche');
  }
  return decide('hold', top.profit !== null && top.profit <= 0
    ? 'below_cost'
    : 'not_worth_repricing');
}

/** For an order that does not trade at the sell station, so nothing can be said about it. */
export function holdElsewhere(capital: number): OrderDecisionRes {
  return {
    action: 'hold',
    reason: 'not_at_sell_station',
    flags: [],
    current: null,
    target: null,
    fee: null,
    replace: false,
    bestPrice: null,
    capital,
    gain: null,
  };
}

type LadderDecision = OrderDecisionRes & { isBuy: boolean; price: number; volumeRemain: number };

/**
 * Cancels the smaller of two waiting buys at about the same price. `ladder` is the account's
 * decisions for one item and side. A buy that is moving away or fills in time is no duplicate.
 * One already at the price stays before one that would be lowered to it.
 */
export function cancelDuplicates<T extends LadderDecision>(
  ladder: readonly T[],
  returnPerDay: number,
): T[] {
  const kept: T[] = [];
  const waits = ({ isBuy, reason }: T) =>
    isBuy && (reason === 'dip_catcher' || reason === 'near_top' || reason === 'lower_to_dip');
  const moves = ({ reason }: T) => Number(reason === 'lower_to_dip');
  const priceAfterwards = (decision: T) => decision.target?.price ?? decision.price;
  const duplicates = new Set<T>();
  for (const decision of ladder.filter(waits).sort((a, b) =>
    moves(a) - moves(b) || b.volumeRemain - a.volumeRemain || b.price - a.price)) {
    if (kept.some((other) => isSamePrice(priceAfterwards(other), priceAfterwards(decision)))) {
      duplicates.add(decision);
    } else {
      kept.push(decision);
    }
  }
  return ladder.map((decision) => (!duplicates.has(decision) ? decision : {
    ...decision,
    action: 'cancel',
    reason: 'smaller_duplicate',
    target: null,
    fee: null,
    replace: false,
    gain: cancelGain(decision.current!, decision.capital, returnPerDay),
  }));
}

/** Actions first, the most ISK gained on top. Holds go last. */
export function rankDecisions<T extends OrderDecisionRes>(decisions: readonly T[]): T[] {
  const isHold = (decision: T) => Number(decision.action === 'hold');
  return [...decisions].sort((a, b) => isHold(a) - isHold(b)
    || (b.gain ?? -Infinity) - (a.gain ?? -Infinity)
    || b.capital - a.capital);
}

/** Expected daily profit per ISK over the buy orders that stay, at their new prices. */
export function buyReturnPerDay(
  decisions: readonly (OrderDecisionRes & { isBuy: boolean })[],
): number {
  let profit = 0;
  let capital = 0;
  for (const decision of decisions) {
    const after = decision.target ?? decision.current;
    if (decision.isBuy && decision.action !== 'cancel' && after !== null && after.profit !== null) {
      profit += Math.max(0, profitPerDay(after));
      capital += decision.capital;
    }
  }
  return profit === 0 ? DEFAULT_RETURN_PER_DAY : profit / capital;
}

function profitPerDay({ profit, cycleDays: days }: OrderOutlookRes): number {
  return profit === null || days === null ? 0 : profit / days;
}

const waitDays = (at: OrderOutlookRes) => Math.min(MAX_WAIT_DAYS, at.cycleDays ?? MAX_WAIT_DAYS);

/** The part of the profit made within the longest wait. Losses count in full. */
function expectedProfit(at: OrderOutlookRes): number | null {
  if (at.profit === null || at.profit <= 0) {
    return at.profit;
  }
  return at.cycleDays === null ? 0 : at.profit * (waitDays(at) / at.cycleDays);
}

/** The change in profit, plus what the capital earns elsewhere in the days saved. */
function repriceGain(
  current: OrderOutlookRes,
  target: OrderOutlookRes,
  capital: number,
  returnPerDay: number,
): number | null {
  const before = expectedProfit(current);
  const after = expectedProfit(target);
  return before === null || after === null
    ? null
    : after - before + returnPerDay * capital * (waitDays(current) - waitDays(target));
}

/**
 * What the capital earns elsewhere while the order would have waited, plus any loss avoided. The
 * order's own profit does not count: a buy is only cancelled when that cannot be relied on.
 */
function cancelGain(
  current: OrderOutlookRes,
  capital: number,
  returnPerDay: number,
): number {
  return returnPerDay * capital * waitDays(current) - Math.min(0, current.profit ?? 0);
}

function outlook(input: DecisionInput, price: number, ahead: number, fee: number): OrderOutlookRes {
  const { volumeRemain } = input;
  const daysToFill = daysFor(ahead + volumeRemain, flowAt(input, price));
  const value = profitAt(input, price);
  const profit = value === null ? null : value.profit - fee;
  return {
    price,
    unitsAhead: ahead,
    daysToFill,
    cycleDays: cycleDays(input, daysToFill),
    profit,
    margin: profit === null || value === null || value.sellValue === 0
      ? null
      : profit / value.sellValue,
  };
}

function profitAt(
  input: DecisionInput,
  price: number,
): { profit: number; sellValue: number } | null {
  const { volumeRemain, rates } = input;
  if (input.isBuy) {
    const resale = resalePrice(input);
    if (rates === null || input.sellRates === null || resale === null) {
      return null;
    }
    const trip = roundTrip({
      buy: { price, rates, mode: 'order' },
      sell: { price: resale, rates: input.sellRates, mode: 'order' },
      quantity: volumeRemain,
    });
    return { profit: trip.netProfit + trip.buyBrokerFee, sellValue: trip.sellValue };
  }
  if (rates === null || input.unitCost === null) {
    return null;
  }
  const sellValue = price * volumeRemain;
  return {
    profit: sellValue * (1 - rates.salesTaxRate) - input.unitCost * volumeRemain,
    sellValue,
  };
}

/** Buyers thin out when a sell price is well above what they have been paying. */
function flowAt(input: DecisionInput, price: number): number {
  if (input.isBuy || input.recentSellPrice === null) {
    return input.flow;
  }
  const premium = price / input.recentSellPrice;
  const above = FLOW_AT_PREMIUM.findIndex(([limit]) => premium <= limit);
  if (above === 0) {
    return input.flow;
  }
  if (above === -1) {
    return input.flow * FLOW_AT_PREMIUM[FLOW_AT_PREMIUM.length - 1][1];
  }
  const [lowPremium, lowShare] = FLOW_AT_PREMIUM[above - 1];
  const [highPremium, highShare] = FLOW_AT_PREMIUM[above];
  const position = (premium - lowPremium) / (highPremium - lowPremium);
  return input.flow * (lowShare + position * (highShare - lowShare));
}

/** The 30-day high lags a price that has moved for good, so recent trades come first. */
function goingRate(input: DecisionInput): number | null {
  return input.recentSellPrice ?? input.usualHigh;
}

/** What a unit sells for now: a lone high sell order does not count for more. */
function sellsForNow(input: DecisionInput): number | null {
  return input.bestSell === null
    ? null
    : Math.min(input.bestSell, goingRate(input) ?? input.bestSell);
}

/** What a bought unit should sell for later. The 30-day high lags a jump, so it is not lowered. */
function resalePrice(input: DecisionInput): number | null {
  const now = sellsForNow(input);
  if (now === null || input.recentSellPrice === null) {
    return now;
  }
  const rise = input.priceChange7 ?? 0;
  const fall = FALL_AFTER_RISE.find(([atLeast]) => rise >= atLeast)?.[1] ?? 0;
  return Math.min(now, input.recentSellPrice * (1 - fall));
}

function daysFor(units: number, flow: number): number | null {
  return flow <= 0 ? null : units / (flow * FLOW_SHARE);
}

/** Orders are tended about once a day, so neither step counts as faster than that. */
function cycleDays(input: DecisionInput, daysToFill: number | null): number | null {
  if (daysToFill === null) {
    return null;
  }
  if (!input.isBuy) {
    return Math.max(1, daysToFill);
  }
  const daysToResell = daysFor(input.volumeRemain, input.exitFlow);
  return daysToResell === null ? null : Math.max(1, daysToFill) + Math.max(1, daysToResell);
}

/** With the profit unknown, a reprice pays when it turns an unlikely fill into a likely one. */
function fillsInTimeAfter(current: OrderOutlookRes, target: OrderOutlookRes): boolean {
  const limit = HOLDING_DAYS.sell;
  return target.daysToFill !== null && target.daysToFill <= limit
    && (current.daysToFill === null || current.daysToFill > limit);
}

function fillsBefore(
  isBuy: boolean,
  other: QueuedOrder,
  price: number,
  issued: string | null,
): boolean {
  if (other.price === price) {
    return issued === null || other.issued < issued;
  }
  return isBuy ? other.price > price : other.price < price;
}

/** A null `issued` is an order placed now, behind every order at the same price. */
function unitsAhead(input: DecisionInput, price: number, issued: string | null): number {
  return [...input.competing, ...input.own]
    .filter((other) => fillsBefore(input.isBuy, other, price, issued))
    .reduce((total, other) => total + other.volumeRemain, 0);
}

/** The highest price with a dip-catcher's margin, or null if the order is there already. */
function dipPrice(input: DecisionInput, current: OrderOutlookRes): number | null {
  const resale = resalePrice(input);
  if (resale === null || input.rates === null || current.margin === null
    || current.margin >= MIN_DIP_MARGIN) {
    return null;
  }
  const value = input.price * input.volumeRemain;
  const fee = repriceOption(input.rates, value, value).modifyFee / input.volumeRemain;
  const price = input.price - (MIN_DIP_MARGIN - current.margin) * resale - fee;
  return price < 0.01 ? null : priceBelow(price);
}

/** One step ahead of each competitor between the order and the top, the top itself excluded. */
function pricesBelowTop(input: DecisionInput): number[] {
  const { isBuy } = input;
  const best = input.competing[0]?.price;
  if (best === undefined) {
    return [];
  }
  const prices = input.competing
    .filter((other) => (isBuy ? other.price >= input.price : other.price <= input.price))
    .map((other) => (isBuy ? priceAbove(other.price) : priceBelow(other.price)))
    .filter((price) => (isBuy ? price <= best : price >= best));
  return [...new Set(prices)];
}

/** Just ahead of the next competitor when that one is far behind, at most at the going rate. */
function priceBehindGap(input: DecisionInput): number | null {
  const next = input.competing[0]?.price;
  if (next === undefined) {
    return null;
  }
  if (input.isBuy) {
    return next < input.price * (1 - GAP_BEHIND) ? priceAbove(next) : null;
  }
  const limit = goingRate(input) ?? next;
  const price = priceBelow(Math.min(next, limit));
  return price > input.price * (1 + GAP_BEHIND) ? price : null;
}

function orderFlags(input: DecisionInput, current: OrderOutlookRes): OrderActionFlag[] {
  const flags: OrderActionFlag[] = [];
  if (current.daysToFill === null
    || current.daysToFill > HOLDING_DAYS[input.isBuy ? 'buy' : 'sell']) {
    flags.push('unlikely_to_fill');
  }
  const sellsFor = sellsForNow(input);
  if (sellsFor !== null && input.usualHigh !== null && sellsFor > input.usualHigh * SPIKE) {
    flags.push('price_spiked');
  }
  if (input.isBuy) {
    if (input.volumeRemain <= input.volumeTotal * NEARLY_FILLED.share
      && input.volumeRemain * input.price < NEARLY_FILLED.capital) {
      flags.push('nearly_filled');
    }
    const openUnits = input.own.reduce((total, order) => total + order.volumeRemain, 0)
      + input.volumeRemain;
    const days = daysFor(openUnits + input.heldUnits, input.exitFlow);
    if (days === null || days > MAX_DAYS_OF_STOCK) {
      flags.push('over_committed');
    }
  } else if ((input.stockAgeDays ?? 0) > AGING_STOCK_DAYS) {
    flags.push('aging_stock');
  }
  return flags;
}
