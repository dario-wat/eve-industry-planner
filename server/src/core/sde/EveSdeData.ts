import { mapify } from '../../lib/util';
import { Type } from './models/Type';
import { Group } from './models/Group';
import { Station } from './models/Station';
import { SolarSystem } from './models/SolarSystem';
import { MarketGroup } from './models/MarketGroup';
import { NpcCorporation } from './models/NpcCorporation';
import { Blueprint } from './models/Blueprint';
import { Category } from './models/Category';
import { SdeRelease } from './models/SdeRelease';
import { TRADE_UNIVERSE_EXCLUDED_CATEGORY_IDS } from '../../const/Categories';

export type EveSdeType = {
  id: number;
  name: string;
  group_id: number;
  meta_group_id: number | null;
  published: boolean | null;
  market_group_id: number | null;
  volume: number | null;
  packaged_volume: number | null;
};

export type EveSdeGroup = {
  id: number;
  name: string;
  category_id: number;
};

export type EveSdeCategory = {
  id: number;
  name: string;
};

export type EveSdeStation = {
  id: number;
  solar_system_id: number;
  owner_id: number | null;
};

export type EveSdeNpcCorporation = {
  id: number;
  name: string;
  faction_id: number | null;
};

export type EveSdeMarketGroup = {
  id: number;
  name: string;
  parent_group_id: number | null;
};

export type EveSdeSolarSystem = {
  id: number;
  region_id: number;
};

export type EveSdeBlueprintMaterial = {
  blueprint_id: number;
  type_id: number;
  quantity: number;
};

export type EveSdeBlueprint = {
  id: number;
  copying_time: number | null;
  invention_time: number | null;
  manufacturing_time: number | null;
  research_material_time: number | null;
  research_time_time: number | null;
  reaction_time: number | null;
};

type SdeSnapshot = {
  release: string | null;
  types: { [type_id: number]: EveSdeType };
  typeByName: { [name: string]: EveSdeType };
  groups: { [group_id: number]: EveSdeGroup };
  categories: { [category_id: number]: EveSdeCategory };
  stations: { [station_id: number]: EveSdeStation };
  solarSystems: { [solar_system_id: number]: EveSdeSolarSystem };
  npcCorporations: { [corporation_id: number]: EveSdeNpcCorporation };
  marketGroups: { [market_group_id: number]: EveSdeMarketGroup };
  bpManufactureMaterialsByBlueprint: { [blueprint_id: number]: EveSdeBlueprintMaterial[] };
  bpManufactureProductsByProduct: { [type_id: number]: EveSdeBlueprintMaterial };
  bpReactionMaterialsByBlueprint: { [blueprint_id: number]: EveSdeBlueprintMaterial[] };
  bpReactionProductsByProduct: { [type_id: number]: EveSdeBlueprintMaterial };
  blueprints: { [blueprint_id: number]: EveSdeBlueprint };
};

/**
 * SDE (Static Data Export) is a collection of data that is static in the
 * EVE universe (e.g. blueprints, stations, types, ...). This data is not
 * queried through ESI, but downloaded from CCP by `npm run load-sde`
 * (`loadDataIntoMySqlScript`), which stores it in the sde_* tables.
 *
 * All the SDE data is loaded into memory when the server starts. This data
 * is used very commonly, and the memory is not big so it's better to preload
 * everything rather than making a lot of queries into MySQL.
 *
 * Services keep the injected instance, so a reload replaces the snapshot
 * inside it rather than the instance.
 */
export default class EveSdeData {
  private static initialized: boolean = false;
  private reloading = false;

  private constructor(private snapshot: SdeSnapshot) {}

  public get release() { return this.snapshot.release; }
  public get types() { return this.snapshot.types; }
  public get typeByName() { return this.snapshot.typeByName; }
  public get groups() { return this.snapshot.groups; }
  public get categories() { return this.snapshot.categories; }
  public get stations() { return this.snapshot.stations; }
  public get solarSystems() { return this.snapshot.solarSystems; }
  public get npcCorporations() { return this.snapshot.npcCorporations; }
  public get marketGroups() { return this.snapshot.marketGroups; }
  public get bpManufactureMaterialsByBlueprint() {
    return this.snapshot.bpManufactureMaterialsByBlueprint;
  }
  public get bpManufactureProductsByProduct() {
    return this.snapshot.bpManufactureProductsByProduct;
  }
  public get bpReactionMaterialsByBlueprint() {
    return this.snapshot.bpReactionMaterialsByBlueprint;
  }
  public get bpReactionProductsByProduct() { return this.snapshot.bpReactionProductsByProduct; }
  public get blueprints() { return this.snapshot.blueprints; }

  public categoryIdFromTypeId(typeId: number): number | undefined {
    const type = this.types[typeId];
    const group = type && this.groups[type.group_id];
    return group?.category_id;
  }

  public categoryNameFromTypeId(typeId: number): string | undefined {
    const type = this.types[typeId];
    const group = type && this.groups[type.group_id];
    const category = group && this.categories[group.category_id];
    return category?.name;
  }

  public regionIdFromStationId(stationId: number): number | undefined {
    const station = this.stations[stationId];
    const solarSystem = station && this.solarSystems[station.solar_system_id];
    return solarSystem?.region_id;
  }

  public typeIdIsReactionFormula(typeId: number): boolean {
    const reactionFormulaGroupIds = [1888, 1889, 1890, 4097];
    const groupId = this.types[typeId]?.group_id;
    return reactionFormulaGroupIds.includes(groupId);
  }

  public productBlueprintFromTypeId(typeId: number): EveSdeBlueprintMaterial | undefined {
    return this.bpManufactureProductsByProduct[typeId] || this.bpReactionProductsByProduct[typeId];
  }

  public productBlueprintTimeDataFromTypeId(typeId: number): EveSdeBlueprint | undefined {
    const blueprintId = this.productBlueprintFromTypeId(typeId)?.blueprint_id;
    return blueprintId !== undefined ? this.blueprints[blueprintId] : undefined;
  }

  /** Published types with a market group, outside the excluded trade categories. */
  private isTradeableType(type: EveSdeType): boolean {
    const categoryId = this.categoryIdFromTypeId(type.id);
    return type.published === true
      && typeof type.market_group_id === 'number'
      && (categoryId === undefined
        || !TRADE_UNIVERSE_EXCLUDED_CATEGORY_IDS.includes(categoryId));
  }

  /** Type IDs that can appear on the regional market and are in scope for station trading. */
  public tradeableTypeIds(): number[] {
    return Object.values(this.types)
      .filter((type) => this.isTradeableType(type))
      .map((type) => type.id);
  }

  /** Tradeable types for the item picker. */
  public tradeableTypes(): { id: number; name: string }[] {
    return Object.values(this.types).flatMap((type) => {
      if (!this.isTradeableType(type)) {
        return [];
      }
      return [{ id: type.id, name: type.name }];
    });
  }

  /** Loads SDE from MySQL into memory. */
  public static async init(): Promise<EveSdeData> {
    if (this.initialized) {
      throw new Error('EveSdeData is already initialized!');
    }
    return new EveSdeData(await genxLoadSnapshot());
  }

  /** Reloads from MySQL if `load-sde` has loaded another release since. Returns whether it did. */
  public async genReloadIfNewRelease(): Promise<boolean> {
    if (this.reloading) {
      return false;
    }
    this.reloading = true;
    try {
      if (await genLoadedRelease() === this.snapshot.release) {
        return false;
      }
      this.snapshot = await genxLoadSnapshot();
      return true;
    } finally {
      this.reloading = false;
    }
  }
}

const SNAPSHOT_ATTEMPTS = 3;

async function genLoadedRelease(): Promise<string | null> {
  const row = await SdeRelease.findOne({ attributes: ['release'], raw: true });
  return row?.release ?? null;
}

/** `load-sde` can swap tables between our reads, so a load must start and end on one release. */
async function genxLoadSnapshot(): Promise<SdeSnapshot> {
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt += 1) {
    const release = await genLoadedRelease();
    const snapshot = await genxReadSnapshot(release);
    if (await genLoadedRelease() === release) {
      return snapshot;
    }
  }
  throw new Error(`The SDE release changed during each of ${SNAPSHOT_ATTEMPTS} loads`);
}

async function genxReadSnapshot(release: string | null): Promise<SdeSnapshot> {
  // Raw rows: model instances for every SDE row roughly double the peak memory of a load.
  const typesData = await Type.findAll({ raw: true }) as unknown as EveSdeType[];
  for (const type of typesData) {
    // MySQL returns BOOLEAN as 0/1 on raw rows.
    type.published = type.published === null ? null : Boolean(type.published);
  }
  const groupsData = await Group.findAll({ raw: true }) as unknown as EveSdeGroup[];
  const categoriesData = await Category.findAll({ raw: true }) as unknown as EveSdeCategory[];
  const stationsData = await Station.findAll({ raw: true }) as unknown as EveSdeStation[];
  const solarSystemsData = await SolarSystem.findAll({ raw: true }) as unknown as
    EveSdeSolarSystem[];
  const npcCorporationsData = await NpcCorporation.findAll({ raw: true }) as unknown as
    EveSdeNpcCorporation[];
  const marketGroupsData = await MarketGroup.findAll({ raw: true }) as unknown as
    EveSdeMarketGroup[];
  const blueprintData = await Blueprint.findAll({ raw: true }) as unknown as BlueprintRow[];
  const blueprintIndexes = indexesFromBlueprints(blueprintData);

  return {
    release,
    types: mapify(typesData, 'id'),
    typeByName: mapify(typesData, 'name'),
    groups: mapify(groupsData, 'id'),
    categories: mapify(categoriesData, 'id'),
    stations: mapify(stationsData, 'id'),
    solarSystems: mapify(solarSystemsData, 'id'),
    npcCorporations: mapify(npcCorporationsData, 'id'),
    marketGroups: mapify(marketGroupsData, 'id'),
    bpManufactureMaterialsByBlueprint: blueprintIndexes.manufactureMaterialsByBlueprint,
    bpManufactureProductsByProduct: blueprintIndexes.manufactureProductsByProduct,
    bpReactionMaterialsByBlueprint: blueprintIndexes.reactionMaterialsByBlueprint,
    bpReactionProductsByProduct: blueprintIndexes.reactionProductsByProduct,
    blueprints: blueprintIndexes.blueprints,
  };
}

type BlueprintRow = { id: number; activities: unknown };

function blueprintActivities(value: unknown) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return (parsed ?? {}) as Record<string, {
    time?: number;
    materials?: { typeID: number; quantity: number }[];
    products?: { typeID: number; quantity: number }[];
  } | undefined>;
}

function blueprintLines(
  blueprintId: number,
  lines: { typeID: number; quantity: number }[] | undefined,
): EveSdeBlueprintMaterial[] {
  return (lines ?? []).map((line) => ({
    blueprint_id: blueprintId,
    type_id: line.typeID,
    quantity: line.quantity,
  }));
}

function activityTime(activity: { time?: number } | undefined): number | null {
  return activity?.time ?? null;
}

/** Builds the manufacturing and reaction indexes from each blueprint's activities JSON. */
function indexesFromBlueprints(rows: BlueprintRow[]) {
  const manufactureMaterialsByBlueprint: { [blueprint_id: number]: EveSdeBlueprintMaterial[] } = {};
  const manufactureProductsByProduct: { [type_id: number]: EveSdeBlueprintMaterial } = {};
  const reactionMaterialsByBlueprint: { [blueprint_id: number]: EveSdeBlueprintMaterial[] } = {};
  const reactionProductsByProduct: { [type_id: number]: EveSdeBlueprintMaterial } = {};
  const blueprints: { [blueprint_id: number]: EveSdeBlueprint } = {};

  for (const row of rows) {
    const id = row.id;
    const activities = blueprintActivities(row.activities);

    const manufacturingMaterials = blueprintLines(id, activities.manufacturing?.materials);
    if (manufacturingMaterials.length > 0) {
      manufactureMaterialsByBlueprint[id] = manufacturingMaterials;
    }
    for (const product of blueprintLines(id, activities.manufacturing?.products)) {
      manufactureProductsByProduct[product.type_id] = product;
    }

    const reactionMaterials = blueprintLines(id, activities.reaction?.materials);
    if (reactionMaterials.length > 0) {
      reactionMaterialsByBlueprint[id] = reactionMaterials;
    }
    for (const product of blueprintLines(id, activities.reaction?.products)) {
      reactionProductsByProduct[product.type_id] = product;
    }

    blueprints[id] = {
      id,
      copying_time: activityTime(activities.copying),
      invention_time: activityTime(activities.invention),
      manufacturing_time: activityTime(activities.manufacturing),
      research_material_time: activityTime(activities.research_material),
      research_time_time: activityTime(activities.research_time),
      reaction_time: activityTime(activities.reaction),
    };
  }

  return {
    manufactureMaterialsByBlueprint,
    manufactureProductsByProduct,
    reactionMaterialsByBlueprint,
    reactionProductsByProduct,
    blueprints,
  };
}
