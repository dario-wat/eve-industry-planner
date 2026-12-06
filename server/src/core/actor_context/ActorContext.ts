import { EsiCharacter } from '../esi/models/EsiCharacter';
import { Account } from '../account/Account';

type CharacterLogin = { character: EsiCharacter; isLoggedIn: boolean };

/**
 * This class represents the currently logged in user/account/actor.
 * It contains a bunch of data and methods to manage the currently logged in
 * user.
 *
 * A new instance is made per request, so lookups are cached for the instance's lifetime.
 */
export default class ActorContext {
  private accountPromise: Promise<Account | null> | null = null;
  private characterLoginsPromise: Promise<CharacterLogin[]> | null = null;

  constructor(
    public readonly accountId: number | null,
    /** Characters picked in the client's character selector; null means all of them. */
    public readonly selectedCharacterIds: number[] | null = null,
  ) {}

  public async genAccount(): Promise<Account | null> {
    if (this.accountId === null) {
      return null;
    }
    this.accountPromise ??= Account.findByPk(this.accountId);
    return await this.accountPromise;
  }

  public async genxAccount(): Promise<Account> {
    return (await this.genAccount())!;
  }

  /** Currently returns one character of all linked ones, ignoring the selection. */
  public async genMainCharacter(): Promise<EsiCharacter | null> {
    const characters = await this.genLoggedInLinkedCharacters();
    if (characters.length === 0) {
      return null;
    }
    return characters[0];
  }

  public async genxMainCharacter(): Promise<EsiCharacter> {
    return (await this.genMainCharacter())!;
  }

  /**
   * Fetches a list of EsiCharacters related to this ActorContext. If logged
   * out, returns an empty list.
   */
  public async genLinkedCharacters(): Promise<EsiCharacter[]> {
    return (await this.genCharacterLogins()).map(({ character }) => character);
  }

  /**
   * Similar to genLinkedCharacters, but only returns the ones with valid
   * refresh tokens (i.e. logged in).
   */
  public async genLoggedInLinkedCharacters(): Promise<EsiCharacter[]> {
    return (await this.genCharacterLogins())
      .filter(({ isLoggedIn }) => isLoggedIn)
      .map(({ character }) => character);
  }

  /**
   * Linked characters narrowed to the selection, logged out ones included. An empty selection
   * means none. Falls back to all linked characters if none of the selected are linked anymore.
   */
  public async genSelectedCharacters(): Promise<EsiCharacter[]> {
    return (await this.genSelectedCharacterLogins()).map(({ character }) => character);
  }

  public async genLoggedInSelectedCharacters(): Promise<EsiCharacter[]> {
    return (await this.genSelectedCharacterLogins())
      .filter(({ isLoggedIn }) => isLoggedIn)
      .map(({ character }) => character);
  }

  private async genSelectedCharacterLogins(): Promise<CharacterLogin[]> {
    const logins = await this.genCharacterLogins();
    const selectedIds = this.selectedCharacterIds;
    if (selectedIds === null) {
      return logins;
    }
    if (selectedIds.length === 0) {
      return [];
    }
    const selected = logins.filter(({ character }) => selectedIds.includes(character.characterId));
    return selected.length > 0 ? selected : logins;
  }

  private genCharacterLogins(): Promise<CharacterLogin[]> {
    this.characterLoginsPromise ??= (async () => {
      const account = await this.genAccount();
      if (account === null) {
        return [];
      }
      const characters = await account.getEsiCharacters();
      return await Promise.all(characters.map(async (character) => ({
        character,
        isLoggedIn: await character.isLoggedIn(),
      })));
    })();
    return this.characterLoginsPromise;
  }
}
