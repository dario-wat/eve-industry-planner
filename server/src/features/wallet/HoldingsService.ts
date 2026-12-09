import { Service } from 'typedi';
import { HoldingsRes } from '@internal/shared';
import ActorContext from '../../core/actor_context/ActorContext';
import EsiQueryService from '../../core/esi/EsiQueryService';
import EveSdeData from '../../core/sde/EveSdeData';
import { EsiCharacter } from '../../core/esi/models/EsiCharacter';
import JitaPriceService from '../market_order_book/JitaPriceService';
import WalletService from './WalletService';
import { holdingCosts } from './holdings';

@Service()
export default class HoldingsService {

  constructor(
    private readonly walletService: WalletService,
    private readonly esiQuery: EsiQueryService,
    private readonly jitaPrices: JitaPriceService,
    private readonly sdeData: EveSdeData,
  ) { }

  /** Unsold purchases of the account's logged-in characters against what they hold now. */
  public async genxHoldings(actorContext: ActorContext): Promise<HoldingsRes> {
    const characters = await actorContext.genLoggedInLinkedCharacters();
    if (characters.length === 0) {
      return { holdings: [], failedCharacters: [] };
    }
    const [{ lots }, { held, failedCharacters }] = await Promise.all([
      this.walletService.genFifo(characters.map((character) => character.characterId)),
      this.genHeld(characters),
    ]);
    const costs = holdingCosts(lots, failedCharacters.length > 0 ? null : held, Date.now());
    const prices = await this.jitaPrices.genxBestPrices(costs.map((row) => row.typeId));
    return {
      holdings: costs.map((row) => ({
        ...row,
        name: this.sdeData.types[row.typeId]?.name ?? String(row.typeId),
        categoryId: this.sdeData.categoryIdFromTypeId(row.typeId),
        jitaBuy: prices.get(row.typeId)?.buy ?? null,
        jitaSell: prices.get(row.typeId)?.sell ?? null,
      })),
      failedCharacters,
    };
  }

  /** Units per type in personal assets and on open personal sell orders. */
  private async genHeld(
    characters: EsiCharacter[],
  ): Promise<{ held: Map<number, number>; failedCharacters: string[] }> {
    const held = new Map<number, number>();
    const add = (typeId: number, quantity: number) =>
      held.set(typeId, (held.get(typeId) ?? 0) + quantity);
    const failedCharacters: string[] = [];
    await Promise.all(characters.map(async ({ characterId, characterName }) => {
      try {
        const [assets, orders] = await Promise.all([
          this.esiQuery.genxAllAssets(characterId),
          this.esiQuery.genxCharacterMarketOrders(characterId),
        ]);
        for (const asset of assets) {
          if (!asset.is_blueprint_copy) {
            add(asset.type_id, asset.quantity);
          }
        }
        for (const order of orders) {
          if (!order.is_buy_order && !order.is_corporation) {
            add(order.type_id, order.volume_remain);
          }
        }
      } catch (error) {
        console.error(`Holdings failed for ${characterId}`, error);
        failedCharacters.push(characterName);
      }
    }));
    return { held, failedCharacters };
  }
}
