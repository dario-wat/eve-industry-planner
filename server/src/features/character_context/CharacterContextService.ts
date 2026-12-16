import {
  CharacterAssetValuesRes,
  CharacterContextRes,
  CharacterSummaryRes,
} from '@internal/shared';
import type { EsiMarketOrder } from 'eve-esi';
import { Service } from 'typedi';
import { chain } from 'underscore';
import ActorContext from '../../core/actor_context/ActorContext';
import EsiQueryService from '../../core/esi/EsiQueryService';
import { EsiCharacter } from '../../core/esi/models/EsiCharacter';
import { genQueryResultPerCharacter } from '../../lib/eveUtil';
import JitaPriceService from '../market_order_book/JitaPriceService';
import {
  assetValues,
  NpcStandings,
  npcStandings,
  orderSlots,
  orderValues,
  Trader,
  TradeSkills,
  tradeSkills,
} from './characterTrading';

export type CharacterContext = {
  characterId: number;
  characterName: string;
  skills: TradeSkills;
  standings: NpcStandings;
  walletBalance: number;
  orderSlots: number;
  orderSlotsUsed: number;
  /** Includes orders placed for a corporation, which use the character's slots too. */
  orders: EsiMarketOrder[];
};

@Service()
export default class CharacterContextService {

  constructor(
    private readonly esiQuery: EsiQueryService,
    private readonly jitaPrices: JitaPriceService,
  ) { }

  /** One character's failure does not hide the others. */
  public async genSummaries(actorContext: ActorContext): Promise<CharacterContextRes> {
    return await genQueryResultPerCharacter(
      actorContext,
      (character) => this.genSummary(character),
    );
  }

  /** Skills and standings only: what the fee resolver needs. */
  public async genxTrader(characterId: number): Promise<Trader> {
    const [{ skills }, standings] = await Promise.all([
      this.esiQuery.genxSkills(characterId),
      this.esiQuery.genxStandings(characterId),
    ]);
    return { skills: tradeSkills(skills), standings: npcStandings(standings) };
  }

  /** Null for a character whose skills or standings could not be read. */
  public async genTraders(characters: EsiCharacter[]): Promise<Map<number, Trader | null>> {
    const unique = chain(characters).uniq(false, (character) => character.characterId).value();
    const entries = await Promise.all(unique.map(async ({ characterId }) => {
      try {
        return [characterId, await this.genxTrader(characterId)] as const;
      } catch (error) {
        console.error(`Trader failed for ${characterId}`, error);
        return [characterId, null] as const;
      }
    }));
    return new Map(entries);
  }

  public async genxForCharacter(character: EsiCharacter): Promise<CharacterContext> {
    const { characterId, characterName } = character;
    const [{ skills }, standings, walletBalance, orders] = await Promise.all([
      this.esiQuery.genxSkills(characterId),
      this.esiQuery.genxStandings(characterId),
      this.esiQuery.genxWalletBalance(characterId),
      this.esiQuery.genxCharacterMarketOrders(characterId),
    ]);
    return {
      characterId,
      characterName,
      skills: tradeSkills(skills),
      standings: npcStandings(standings),
      walletBalance,
      orderSlots: orderSlots(skills),
      orderSlotsUsed: orders.length,
      orders,
    };
  }

  /** Slower than the summaries (every asset page), so the client loads it separately. */
  public async genAssetValues(actorContext: ActorContext): Promise<CharacterAssetValuesRes> {
    return await genQueryResultPerCharacter(actorContext, async ({ characterId }) => {
      try {
        const values = await this.genxAssetValues(characterId);
        return { characterId, buyValue: values.buy, sellValue: values.sell };
      } catch (error) {
        console.error(`Asset values failed for ${characterId}`, error);
        return { characterId, buyValue: null, sellValue: null };
      }
    });
  }

  public async genxAssetValues(characterId: number): Promise<{ buy: number; sell: number }> {
    const assets = await this.esiQuery.genxAllAssets(characterId);
    const prices = await this.jitaPrices.genxBestPrices(assets.map((asset) => asset.type_id));
    return assetValues(assets, prices);
  }

  private async genSummary(character: EsiCharacter): Promise<CharacterSummaryRes> {
    const { characterId, characterName } = character;
    try {
      const context = await this.genxForCharacter(character);
      const values = orderValues(context.orders);
      return {
        characterId,
        characterName,
        error: null,
        walletBalance: context.walletBalance,
        orderSlots: context.orderSlots,
        orderSlotsUsed: context.orderSlotsUsed,
        buyOrderValue: values.buy,
        sellOrderValue: values.sell,
      };
    } catch (error) {
      console.error(`Character context failed for ${characterId}`, error);
      return {
        characterId,
        characterName,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
