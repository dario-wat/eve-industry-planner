import { Service } from 'typedi';
import memoize from 'memoizee';
import { TradeBookRes, TradeFeeRatesRes, TradeScanRes } from '@internal/shared';
import ActorContext from '../../core/actor_context/ActorContext';
import CharacterContextService from '../character_context/CharacterContextService';
import TradeSettingsService from '../trade_settings/TradeSettingsService';
import LocationNameService from '../../core/query/LocationNameService';
import FeeResolverService from '../fees/FeeResolverService';
import { genStoredBook, genStoredScanBook } from '../market_order_book/storedBook';
import MarketHistorySummaryService from '../market_history/MarketHistorySummaryService';
import {
  CANDIDATE_MIN_DAYS_TRADED,
  CANDIDATE_MIN_MEDIAN_DAILY_ISK,
  CANDIDATE_WINDOW_DAYS,
} from '../market_history/candidates';
import { THE_FORGE } from '../../const/IDs';
import { tradeScanItems } from './tradeScan';
import TradeCompetitionService from './TradeCompetitionService';
import TradeFlowService from './TradeFlowService';

/** The book changes once per 5-minute poll; a short cache spares reloading it on every visit. */
const SCAN_CACHE_MS = 60_000;

@Service()
export default class TradeService {

  constructor(
    private readonly characterContextService: CharacterContextService,
    private readonly feeResolver: FeeResolverService,
    private readonly tradeSettingsService: TradeSettingsService,
    private readonly locationNameService: LocationNameService,
    private readonly marketHistorySummaryService: MarketHistorySummaryService,
    private readonly tradeCompetitionService: TradeCompetitionService,
    private readonly tradeFlowService: TradeFlowService,
  ) {
    this.genScanAt = memoize(this.genScanAt.bind(this), {
      primitive: true,
      promise: true,
      maxAge: SCAN_CACHE_MS,
    });
  }

  /** The account's buy and sell stations, and fee rates there for each selected character. */
  public async genxFeeRates(actorContext: ActorContext): Promise<TradeFeeRatesRes> {
    const [characters, stations, locations] = await Promise.all([
      actorContext.genLoggedInSelectedCharacters(),
      this.tradeSettingsService.genxStations(actorContext),
      this.tradeSettingsService.genxLocations(actorContext),
    ]);
    const location = (locationId: number) =>
      locations.find((l) => l.locationId === locationId)!;
    return {
      buyLocation: location(stations.buyLocationId),
      sellLocation: location(stations.sellLocationId),
      characters: await Promise.all(characters.map(async ({ characterId, characterName }) => {
        try {
          const trader = await this.characterContextService.genxTrader(characterId);
          return {
            characterId,
            characterName,
            error: null,
            buyRates: this.feeResolver.feeRates(trader, stations.buyLocationId),
            sellRates: this.feeResolver.feeRates(trader, stations.sellLocationId),
          };
        } catch (error) {
          console.error(`Fee rates failed for ${characterId}`, error);
          return {
            characterId,
            characterName,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      })),
    };
  }

  public async genxBook(actorContext: ActorContext, typeId: number): Promise<TradeBookRes> {
    const { orders, observedAt } = await genStoredBook([typeId]);
    const locationNames = await this.locationNameService.genShortNames(
      actorContext,
      orders.map((order) => order.locationId),
    );
    return { observedAt, locationNames, orders };
  }

  /** Every candidate's competing buy and sell orders at the account's sell station. */
  public async genxScan(actorContext: ActorContext): Promise<TradeScanRes> {
    const station = await this.tradeSettingsService.genxTradingStation(actorContext);
    return await this.genScanAt(station.locationId, station.systemId);
  }

  private async genScanAt(locationId: number, systemId: number): Promise<TradeScanRes> {
    const typeIds = await this.marketHistorySummaryService.genCandidateTypeIds(
      THE_FORGE,
      CANDIDATE_WINDOW_DAYS,
      CANDIDATE_MIN_DAYS_TRADED,
      CANDIDATE_MIN_MEDIAN_DAILY_ISK,
    );
    const [{ orders, observedAt }, competition, flows] = await Promise.all([
      genStoredScanBook(locationId, typeIds),
      this.tradeCompetitionService.genStationCompetition(locationId, typeIds),
      this.tradeFlowService.genFlows(typeIds),
    ]);
    return {
      observedAt,
      items: tradeScanItems(orders, { locationId, systemId }, competition, flows),
    };
  }
}
