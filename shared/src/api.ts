import type { FeeRates } from './tradeFees';

export type EveAssetsRes = {
  character_name: string;
  name: string;
  typeId: number;
  categoryId: number | undefined;
  quantity: number;
  location: string;
}[];

export type EveAssetsLocationsRes = {
  locationId: number;
  locationName: string;
}[];

type EveNameRes = {
  category: string;
  id: number;
  name: string;
};

export type EveContractsRes = {
  title: string;
  status: string;
  price: number;
  type: string;
  availability: string;
  assignee: EveNameRes | null;
  issuer: EveNameRes | null;
  acceptor: EveNameRes | null;
  date_expired: string;
  date_accepted: string | null;
}[];

export type EveIndustryJobsRes = {
  character_name: string;
  activity: string;
  blueprint_name: string;
  progress: number;
  end_date: string;
  runs: number;
  location: string | null;
  status: string;
  product_name: string;
  product_type_id: number;
  category_id: number | undefined;
}[];

export type EveIndustryJobHistoryRes = {
  product_name: string;
  product_type_id: number;
  category_id: number | undefined;
  category_name: string | undefined;
  meta: number | null | undefined;
  count: number;
}[];

export type EvePortraitRes = {
  px64x64: string;
};

export type EveLoggedInUserRes = {
  character_ids: number[];
  character_names: string[];
};

export type PlannedProductsRes = {
  name: string;
  typeId: number;
  group: string;
  categoryId: number | undefined;
  quantity: number;
  stock: number;
  active: number;
}[];

export type PlannedProductsWithErrorRes = {
  name: string;
  typeId?: number;
  group?: string;
  categoryId?: number | undefined;
  quantity?: number;
  stock?: number;
  active?: number;
  error?: string;
}[];

export type MaterialStationRes = {
  station_name: string | null;
  station_id: number;
};

export type MaterialStationsRes = MaterialStationRes[];

export type ProductionPlanRes = {
  blueprintRuns: {
    typeId: number;
    categoryId: number | undefined;
    productionCategory: string;
    blueprintExists: boolean;
    name: string;
    runs: number;
    activeRuns: number;
    daysToRun: number;
  }[];
  materials: {
    typeId: number;
    categoryId: number | undefined;
    name: string;
    quantity: number;
  }[];
};

export type WalletTransactionsRes = {
  transactionId: number;
  characterName: string;
  date: string;
  isBuy: boolean;
  locationName: string | null;
  locationId: number;
  quantity: number;
  typeId: number;
  name: string;
  categoryId: number | undefined;
  unitPrice: number;
}[];

export type TradeFeeType = 'brokers_fee' | 'market_provider_tax' | 'transaction_tax';

export type TransactionsPageRes = {
  transactions: (WalletTransactionsRes[number] & {
    /** Sales tax booked in the same second as this sale; 0 for buys. */
    salesTax: number;
    /**
     * Broker fees and structure tax. When the trade is tied to its order, the order's fees per
     * unit times the units traded. Otherwise a share by ISK traded of its character's fees in the
     * same month that are not tied to an order.
     */
    brokerFee: number;
    /**
     * Sales only: sale minus its fees minus the cost of the oldest earlier purchases (with their
     * fees), from all history, not just the date range. Covers only the units matched to
     * purchases; null when none.
     */
    profit: number | null;
    /** Sales only: units matched to earlier purchases; 0 for buys. */
    matchedQuantity: number;
    /** Sales only: what the matched units cost, with their buy fees; 0 for buys. */
    matchedCost: number;
  })[];
  /** Fee journal entries in the range, amounts positive. */
  fees: { date: string; amount: number; type: TradeFeeType }[];
  /**
   * Per order no longer open, the fees of its units that never filled, dated at its last fee.
   * Only orders with fees tied to them, so none before late Nov 2026.
   */
  sunkFees: {
    date: string;
    typeId: number;
    name: string | undefined;
    locationName: string | null;
    amount: number;
  }[];
};

/**
 * One item with unsold purchases in the wallet record, across all history. Purchases count as
 * sold oldest first, so the units really held are the newest of them.
 */
export type HoldingRes = {
  typeId: number;
  name: string;
  categoryId: number | undefined;
  /** Units bought and never sold, per the wallet record. */
  unsold: number;
  /** Units in personal assets plus open personal sell orders; null when not all could be read. */
  held: number | null;
  /** The newest unsold units, up to what is held (all unsold units when held is unknown). */
  units: number;
  /** What `units` cost, with buy fees. */
  cost: number;
  /** When the oldest of `units` was bought; null without units. */
  oldestDate: string | null;
  /** Cost of `units` by age: under 7 days, 7 to 30, 30 to 90, over 90. */
  costByAge: [number, number, number, number];
  /** Unsold units not found in assets or sell orders (used, contracted, lost), and their cost. */
  missingUnits: number;
  missingCost: number;
  /** Best Jita 4-4 orders in the stored book; null without orders there. */
  jitaBuy: number | null;
  jitaSell: number | null;
};

export type HoldingsRes = {
  holdings: HoldingRes[];
  /** Characters whose assets or orders could not be read. `held` is null while any are listed. */
  failedCharacters: string[];
};

export type MarketOrdersRes = {
  characterName: string;
  typeId: number;
  name: string;
  categoryId: number | undefined;
  /** Short name ("Jita 4-4", "Perimeter TTT"). */
  locationName: string | null;
  locationId: number;
  price: number;
  volumeRemain: number;
  volumeTotal: number;
  isBuy: boolean;
  issuedDate: string;
  duration: number;
  /** Fee to undercut, at about the same order value. Null if the location's fees are unknown. */
  modifyFee: number | null;
  /** Fee to cancel and place a new order instead. */
  replaceFee: number | null;
  orderId: number;
  /** Against the book at the sell station set in Settings. Null when the book is unavailable. */
  standing: OrderStandingRes | null;
}[];

export type ActivityKind = 'repriced' | 'appeared' | 'traded';

export type ActivitySideCounts = { repriced: number; appeared: number; unitsTraded: number };

/** One UTC day. Sell side counts only the sell station; buy side the whole stored book. */
export type TradeActivityDayRes = {
  date: string;
  buy: ActivitySideCounts;
  sell: ActivitySideCounts;
};

export type TradeActivityStationRes = {
  locationId: number;
  locationName: string | null;
  isBuy: boolean;
  repriced: number;
  /** Distinct orders that repriced. */
  repricingOrders: number;
  appeared: number;
  unitsTraded: number;
};

export type TradeActivityEventRes = {
  observedAt: string;
  kind: 'repriced' | 'appeared';
  orderId: number;
  locationName: string | null;
  isBuy: boolean;
  price: number;
  previousPrice: number | null;
};

/** Order book events for one item from the 5-minute poll. */
export type TradeActivityRes = {
  sellLocationId: number;
  sellLocationName: string | null;
  days: TradeActivityDayRes[];
  /** Rolling last 24 hours, per station and side. */
  last24h: TradeActivityStationRes[];
  /** Newest reprices and new orders first. */
  recent: TradeActivityEventRes[];
  /** Fights for the top at the sell station. */
  competition: TradeCompetitionRes;
  /** The days of `days` the trade ledger covers, oldest first. Today is partial. */
  flowDays: TradeFlowDayRes[];
};

/**
 * How the top of one side is fought over at a trading station, from the top-of-book record the
 * 5-minute poll keeps for candidates. Null on a side with no record.
 */
export type CompetitionSideRes = {
  /** Hours of record in the window, without daily downtime. */
  coveredHours: number;
  /** Times a different order took the top at a better price. */
  undercuts: number;
  /** coveredHours / undercuts; null when nobody undercut. */
  hoursPerUndercut: number | null;
  /**
   * Different orders that undercut by changing their price, as opposed to new listings: roughly
   * the traders working the item.
   */
  repricers: number;
  /** Share of undercuts made by a newly listed order; null when none are known either way. */
  newListingShare: number | null;
  /** Median undercut, as a share of the price it beat. */
  medianUndercut: number | null;
  /**
   * Median move of the top toward the other side over 24 hours, as a share of the price: how
   * far ahead of a day-old order the top is. Negative when it moved away. Null until a day and a
   * few hours are recorded.
   */
  driftPerDay: number | null;
};

export type TopCause = 'start' | 'beaten' | 'repriced' | 'left';

/** A change of the order on top. orderId and price are null when the side went empty. */
export type TopChangeRes = {
  observedAt: string;
  isBuy: boolean;
  cause: TopCause;
  orderId: number | null;
  price: number | null;
  previousPrice: number | null;
};

/** One spell of an order on top, ended by an undercut or by the order leaving. */
export type TopTenureRes = { minutes: number; beaten: boolean };

export type TradeCompetitionSideRes = {
  stats: CompetitionSideRes | null;
  /** Undercuts in the heatmap window per UTC weekday (0 = Monday) and hour. */
  heatmap: number[][];
  /** Spells that started and ended in the stats window. */
  tenures: TopTenureRes[];
};

export type TradeCompetitionRes = {
  windowDays: number;
  heatmapDays: number;
  buy: TradeCompetitionSideRes;
  sell: TradeCompetitionSideRes;
  /** Newest first. */
  recent: TopChangeRes[];
};

export type OrderStandingRes =
  | { status: 'top'; nextPrice: number | null }
  | {
    status: 'outbid';
    bestPrice: number;
    bestLocationName: string | null;
    ordersAhead: number;
  }
  | { status: 'away'; stationName: string | null };

export type CharacterSummaryRes = {
  characterId: number;
  characterName: string;
} & ({
  error: null;
  walletBalance: number;
  orderSlots: number;
  /** Counts corporation orders too. */
  orderSlotsUsed: number;
  /** Price x remaining volume, without corporation orders. */
  buyOrderValue: number;
  sellOrderValue: number;
} | {
  error: string;
});

export type CharacterContextRes = CharacterSummaryRes[];

export type TradeLocationRes = {
  locationId: number;
  systemId: number;
  /** Null when no logged-in character can see the structure. */
  name: string | null;
};

export type TradeSettingsRes = {
  buyLocationId: number;
  sellLocationId: number;
  /** Every station that can be picked. */
  locations: TradeLocationRes[];
};

export type CharacterFeeRatesRes = {
  characterId: number;
  characterName: string;
} & ({
  error: null;
  /** Null where the station's fees are unknown. */
  buyRates: FeeRates | null;
  sellRates: FeeRates | null;
} | {
  error: string;
});

export type TradeFeeRatesRes = {
  buyLocation: TradeLocationRes;
  sellLocation: TradeLocationRes;
  /** Logged-in characters picked in the character selector. */
  characters: CharacterFeeRatesRes[];
};

/** One open order from the stored order book. */
export type TradeBookOrderRes = {
  orderId: number;
  typeId: number;
  locationId: number;
  systemId: number;
  isBuy: boolean;
  price: number;
  volumeRemain: number;
  minVolume: number;
  /** 'station', 'solarsystem', 'region', or a jump count. Matters for buy orders only. */
  range: string;
  issued: string;
};

/**
 * Every open order for one item in the stored book: all of Jita's stations and the Perimeter
 * structures. Orders elsewhere in the region, including ranged buy orders, are not stored.
 */
export type TradeBookRes = {
  /** Newest change to any of these orders, not the time of the last poll. */
  observedAt: string | null;
  orders: TradeBookOrderRes[];
  /** Short name per location ID ("Jita 4-4", "Perimeter TTT"), for the locations ESI could name. */
  locationNames: Record<number, string>;
};

/** The orders a new order on one side competes with at the sell station. */
export type TradeScanSideRes = {
  bestPrice: number;
  orderCount: number;
  /** Units within 1% of the best price. */
  depth1Pct: number;
  competition: CompetitionSideRes | null;
};

/**
 * Units leaving one side's orders in Jita and Perimeter, from the 5-minute poll: partial fills
 * plus vanished orders classified as filled. Orders listed and filled between two polls are
 * never seen.
 */
export type TradeFlowSideRes = {
  units: number;
  /** Units on vanished orders classified neither filled nor cancelled. */
  unknownUnits: number;
};

/**
 * Buy side: units sold into buy orders, which is what fills yours. Sell side: units bought from
 * sell orders. Not split by station.
 */
export type TradeFlowRes = {
  buy: TradeFlowSideRes;
  sell: TradeFlowSideRes;
};

/** Units per day over the last `windowDays` full UTC days. */
export type TradeFlowWindowRes = TradeFlowRes & {
  windowDays: number;
  /** Days of the window the ledger covers, which the units are divided by. */
  daysCovered: number;
};

/** One UTC day of the trade flow. */
export type TradeFlowDayRes = TradeFlowRes & { date: string };

/** Null on a side with no competing orders. */
export type TradeScanItemRes = {
  typeId: number;
  buy: TradeScanSideRes | null;
  sell: TradeScanSideRes | null;
  /** One per window (7, 30, 90 days) the ledger covers and the type has rows in. */
  flows: TradeFlowWindowRes[];
};

/**
 * Every candidate (see docs/market.md) with orders at the account's sell station in the stored
 * book. Buy side: every buy order a seller there can fill. Sell side: sell orders at the station.
 */
export type TradeScanRes = {
  /** Newest change to any of these orders, close to the time of the last poll. */
  observedAt: string | null;
  items: TradeScanItemRes[];
};

/**
 * Personal assets at the best Jita 4-4 buy and sell order, without blueprint copies.
 * Null when the assets could not be valued.
 */
export type CharacterAssetValuesRes = {
  characterId: number;
  buyValue: number | null;
  sellValue: number | null;
}[];

/** Daily snapshots from the net worth job. Order values are price x remaining volume. */
export type NetWorthHistoryRes = {
  characters: { characterId: number; characterName: string }[];
  days: {
    day: string;
    characterId: number;
    wallet: number;
    buyOrders: number;
    sellOrders: number;
    /** Personal assets at the best Jita 4-4 buy and sell order. */
    assetsBuy: number;
    assetsSell: number;
    /** Donations and corp wallet withdrawals from outside the selected characters since the
     * character's previous snapshot. 0 on its first snapshot. */
    inOut: number;
  }[];
};

export type MarketHistoryRes = {
  average: number;
  date: string;
  highest: number;
  lowest: number;
  order_count: number;
  volume: number;
}[];

export type MarketHistoryScanWindowRes = {
  windowDays: number;
  medianPrice: number | null;
  priceChange: number | null;
  medianUnits: number;
  medianIsk: number;
  medianOrders: number;
  daysTraded: number;
  medianRange: number | null;
  iskWeightedRange: number | null;
  medianPriceInRange: number | null;
  /** Medians of the daily lowest and highest trade price, over days with trades. */
  medianLow: number | null;
  medianHigh: number | null;
};

export type MarketHistoryScanItemRes = {
  typeId: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  windows: MarketHistoryScanWindowRes[];
};

export type MarketHistoryScanRes = {
  regionId: number;
  asOfDate: string;
  items: MarketHistoryScanItemRes[];
};

export type LinkedCharacterRes = {
  characterId: number;
  characterName: string | undefined;
  portrait: string | null;
  /** The character has no usable login and has to log in again. */
  tokenExpired: boolean;
  /** Picked in the global character selector, so the data views include it. */
  selected: boolean;
}[];

export type EveSdeTypesRes = { id: number; name: string }[];

export type MarketOrdersComparisonRes = {
  stationId: number;
  stationName: string;
  items: {
    typeId: number;
    categoryId: number | undefined;
    name: string;
    price: number | null;
    quantity: number;
  }[];
}[];

export type ParseErrorRes = { name: string; error: string }[];

export type MarketOrdersComparisonWithErrorsRes = MarketOrdersComparisonRes | ParseErrorRes;

export type JobRunStatusRes = 'running' | 'success' | 'failure';

export type JobRunRes = {
  id: number;
  status: JobRunStatusRes;
  startedAt: string;
  finishedAt: string | null;
  elapsedMs: number | null;
  peakRssMb: number | null;
  error: string | null;
  summary: Record<string, unknown> | null;
};

export type JobsRes = {
  jobName: string;
  /** Null for jobs that only run by hand. */
  schedule: string | null;
  /** Newest first. */
  runs: JobRunRes[];
}[];

export type OrderAction = 'reprice' | 'cancel' | 'hold';

export type OrderActionReason =
  // Reprice
  | 'outbid'
  | 'gap_behind'
  | 'better_below_top'
  | 'lower_to_dip'
  // Cancel
  | 'loses_money'
  | 'margin_gone'
  | 'out_of_reach'
  | 'queue_too_long'
  | 'thin_dip'
  | 'smaller_duplicate'
  // Hold
  | 'on_top'
  | 'fills_in_time'
  | 'near_top'
  | 'dip_catcher'
  | 'higher_tranche'
  | 'below_cost'
  | 'not_worth_repricing'
  | 'not_at_sell_station'
  | 'missing_data';

export type OrderActionFlag =
  | 'unlikely_to_fill'
  | 'over_committed'
  | 'aging_stock'
  | 'price_spiked'
  | 'nearly_filled';

/** What an order is expected to do at one price. */
export type OrderOutlookRes = {
  price: number;
  /** Units a trade fills before this order, your own better-priced orders included. */
  unitsAhead: number;
  /** Null when nothing traded on this side. */
  daysToFill: number | null;
  /** Days until the ISK is back: to fill, and for a buy also to resell. */
  cycleDays: number | null;
  /** Profit on the remaining units after every fee still to pay. Null when the cost is unknown. */
  profit: number | null;
  /** Profit over sell value. */
  margin: number | null;
};

export type OrderDecisionRes = {
  action: OrderAction;
  reason: OrderActionReason;
  flags: OrderActionFlag[];
  /** Null when the order does not trade at the sell station. */
  current: OrderOutlookRes | null;
  /** At the price to move to. Null unless the action is a reprice. */
  target: OrderOutlookRes | null;
  /** The cheaper of modifying and replacing. Null unless the action is a reprice. */
  fee: number | null;
  /** Cancel and place a new order, because it costs less than modifying. */
  replace: boolean;
  /** Best competing price, or null without competition. */
  bestPrice: number | null;
  /** ISK in the order: escrow for a buy, cost of the stock for a sell (order value if unknown). */
  capital: number;
  /**
   * Expected ISK gained by taking the action: the change in profit, plus what the capital earns
   * elsewhere in the time saved. For a buy lowered instead of cancelled, the profit expected at
   * its new price. What actions are ranked by. Null when the profit is unknown.
   */
  gain: number | null;
};

export type DailyActionRes = OrderDecisionRes & {
  orderId: number;
  characterId: number;
  characterName: string;
  typeId: number;
  name: string;
  categoryId: number | undefined;
  isBuy: boolean;
  locationName: string | null;
  price: number;
  volumeRemain: number;
  /** When the order can be modified again; null when it already can. */
  cooldownUntil: string | null;
  /** Where the price now sits among the window's daily averages: 0 = lowest, 1 = highest. */
  range30: number | null;
  range90: number | null;
};

export type DailyActionsRes = {
  /** When the order book was last polled. */
  observedAt: string | null;
  /** Reprices and cancels first, most ISK gained first, then holds. */
  actions: DailyActionRes[];
  /** Characters whose orders or assets could not be read, so the list may be incomplete. */
  failedCharacters: string[];
};

/**
 * What happened to an order in the day after the advice. `vanished` left the book without a
 * known cause; `untracked` is an order the stored book does not cover.
 */
export type AdviceTakenRes =
  | 'repriced'
  | 'cancelled'
  | 'filled'
  | 'expired'
  | 'vanished'
  | 'unchanged'
  | 'pending'
  | 'untracked';

/** One saved piece of advice, judged against what the order did afterwards. */
export type ScoredAdviceRes = {
  day: string;
  decidedAt: string;
  orderId: number;
  characterId: number;
  typeId: number;
  name: string;
  isBuy: boolean;
  action: OrderAction;
  reason: OrderActionReason;
  price: number;
  newPrice: number | null;
  volumeRemain: number;
  gain: number | null;
  taken: AdviceTakenRes;
  /** The price it was moved to, when it was repriced. */
  takenPrice: number | null;
  /** Whether the advice was followed. Null while unknown, or if the order filled or left first. */
  followed: boolean | null;
  /** Days to fill the advice expected for the price the order then had. Null when unknown. */
  predictedDays: number | null;
  /**
   * Share of its units filled within 1, 3 and 7 days of the advice, or of the reprice that
   * followed it. Null until known, or when the order was moved or vanished before then.
   */
  filled1: number | null;
  filled3: number | null;
  filled7: number | null;
  daysToFull: number | null;
  /** Whether it filled within the predicted days. Null until known. */
  onTime: boolean | null;
  /** For a cancel: whether others traded at the order's price within 7 days. Null until known. */
  priceReached: boolean | null;
};

export type ScorecardRowRes = {
  action: OrderAction;
  reason: OrderActionReason;
  advice: number;
  /** Followed among the advice whose outcome is known. */
  followed: number;
  followedKnown: number;
  /** Mean share of units filled within 7 days, where the advice was followed and where not. */
  filled7Followed: number | null;
  filled7Ignored: number | null;
  onTime: number;
  onTimeKnown: number;
  priceReached: number;
  priceReachedKnown: number;
  medianPredictedDays: number | null;
};

export type DailyActionScorecardRes = {
  /** First day of advice covered. */
  from: string;
  /** Book events are known up to here. */
  dataUntil: string | null;
  summary: ScorecardRowRes[];
  /** Newest first. */
  advice: ScoredAdviceRes[];
};
