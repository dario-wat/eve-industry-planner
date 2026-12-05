/*
 * Downloads the latest SDE release from CCP (https://sde.evetech.net) and
 * loads the tables the app uses into the sde_* tables.
 *
 * 1. Reads the latest release. Stops if it is already loaded (see sde_release).
 * 2. Downloads the JSONL files into sde/<release>/ (reused on a rerun).
 * 3. Parses and validates every file before touching the database.
 * 4. Fills sde_*__new staging tables, then swaps them all in with one atomic
 *    RENAME TABLE, so a failure leaves the loaded data as it was.
 *
 * Values are stored raw, with no normalization or defaults. The server picks
 * up a new release by itself within 15 minutes (EveSdeData.genReloadIfNewRelease).
 * Runs daily on the Pi; each run is recorded in app_job_runs as `sde`.
 *
 *   npm run load-sde
 *   npm run load-sde -- --force          reload even if the release is loaded
 *   npm run load-sde -- --allow-shrink   accept a table much smaller than now
 *   SDE_LOAD_QUIET=1 npm run load-sde
 *   SDE_DIR=/tmp/sde ...                 download somewhere other than sde/
 */
import 'reflect-metadata';

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { styleText } from 'node:util';
import Container from 'typedi';
import { Model, ModelStatic, QueryTypes, Sequelize } from 'sequelize';
import { Group } from '../core/sde/models/Group';
import { Type } from '../core/sde/models/Type';
import { Category } from '../core/sde/models/Category';
import { Station } from '../core/sde/models/Station';
import { SolarSystem } from '../core/sde/models/SolarSystem';
import { MarketGroup } from '../core/sde/models/MarketGroup';
import { NpcCorporation } from '../core/sde/models/NpcCorporation';
import { Blueprint } from '../core/sde/models/Blueprint';
import { SdeRelease } from '../core/sde/models/SdeRelease';
import { initDatabaseForSdeScript } from '../loaders/initDatabase';
import { genxRunJob } from '../core/job/runJob';

const SDE_BASE_URL = 'https://sde.evetech.net/tranquility';
const SDE_DIR = path.resolve(process.env.SDE_DIR || path.join(__dirname, '../../../sde'));
const RELEASE_PATTERN = /^\d{8}T\d{6}Z$/;
const INSERT_CHUNK_SIZE = 2000;
// Far fewer rows than the live table points at a bad download or a format change.
const MIN_ROW_RATIO = 0.9;
const STAGING_SUFFIX = '__new';
const OLD_SUFFIX = '__old';

const loggingEnabled = process.env.SDE_LOAD_QUIET !== '1';

type SdeRecord = Record<string, unknown>;
type Row = { id: number } & Record<string, string | number | boolean | null>;

type TableSpec = {
  sdeTable: string;
  model: ModelStatic<Model>;
  toRow: (record: SdeRecord) => Row;
};

type LatestReleaseRes = {
  release?: unknown;
  buildNumber?: unknown;
  releaseDate?: unknown;
  tables?: Record<string, { jsonl?: { url?: unknown } } | undefined>;
};

type ReleaseInfo = {
  release: string;
  buildNumber: number;
  releaseDate: Date;
  jsonlUrlByTable: Map<string, string>;
};

type Cli = { force: boolean; allowShrink: boolean };

type LoadSummary = {
  latestRelease: string;
  previousRelease: string | null;
  loaded: boolean;
  rows?: Record<string, number>;
};

function log(label: string): void {
  if (!loggingEnabled) return;
  console.log(styleText('cyan', label));
}

/** Phases for one table, printed on a single indented line (download · parse · insert). */
function createPhaseLine(): { step: (phase: string) => void; end: () => void } {
  let open = false;

  return {
    step(phase: string): void {
      if (!loggingEnabled) return;
      const chunk = open ? ` · ${phase}` : `  ${phase}`;
      open = true;
      process.stdout.write(styleText('white', chunk));
    },
    end(): void {
      if (!loggingEnabled || !open) return;
      process.stdout.write('\n');
      open = false;
    },
  };
}

function parseArgs(argv: string[]): Cli {
  const cli: Cli = { force: false, allowShrink: false };
  for (const arg of argv) {
    if (arg === '--force') {
      cli.force = true;
    } else if (arg === '--allow-shrink') {
      cli.allowShrink = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return cli;
}

function requireInt(record: SdeRecord, field: string): number {
  const value = record[field];
  if (!Number.isInteger(value)) {
    throw new Error(`${field} is missing or not an integer`);
  }
  return value as number;
}

function optionalInt(record: SdeRecord, field: string): number | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value)) throw new Error(`${field} is not an integer`);
  return value as number;
}

function optionalNumber(record: SdeRecord, field: string): number | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number') throw new Error(`${field} is not a number`);
  return value;
}

function optionalBool(record: SdeRecord, field: string): boolean | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') throw new Error(`${field} is not a boolean`);
  return value;
}

function englishName(record: SdeRecord): string {
  const name = record.name as { en?: unknown } | undefined;
  if (typeof name?.en !== 'string') throw new Error('name.en is missing');
  return name.en;
}

function jsonObject(record: SdeRecord, field: string): string {
  const value = record[field] ?? {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} is not an object`);
  }
  return JSON.stringify(value);
}

const TABLES: TableSpec[] = [
  {
    sdeTable: 'types',
    model: Type,
    toRow: (r) => ({
      id: requireInt(r, 'typeID'),
      group_id: requireInt(r, 'groupID'),
      name: englishName(r),
      meta_group_id: optionalInt(r, 'metaGroupID'),
      published: optionalBool(r, 'published'),
      market_group_id: optionalInt(r, 'marketGroupID'),
      volume: optionalNumber(r, 'volume'),
      packaged_volume: optionalNumber(r, 'packagedVolume'),
    }),
  },
  {
    sdeTable: 'groups',
    model: Group,
    toRow: (r) => ({
      id: requireInt(r, 'groupID'),
      category_id: requireInt(r, 'categoryID'),
      name: englishName(r),
    }),
  },
  {
    sdeTable: 'categories',
    model: Category,
    toRow: (r) => ({
      id: requireInt(r, 'categoryID'),
      name: englishName(r),
    }),
  },
  {
    sdeTable: 'mapSolarSystems',
    model: SolarSystem,
    toRow: (r) => ({
      id: requireInt(r, 'solarSystemID'),
      region_id: requireInt(r, 'regionID'),
    }),
  },
  {
    sdeTable: 'npcStations',
    model: Station,
    toRow: (r) => ({
      id: requireInt(r, 'stationID'),
      solar_system_id: requireInt(r, 'solarSystemID'),
      owner_id: requireInt(r, 'ownerID'),
    }),
  },
  {
    sdeTable: 'npcCorporations',
    model: NpcCorporation,
    toRow: (r) => ({
      id: requireInt(r, 'corporationID'),
      faction_id: optionalInt(r, 'factionID'),
      name: englishName(r),
    }),
  },
  {
    sdeTable: 'marketGroups',
    model: MarketGroup,
    toRow: (r) => ({
      id: requireInt(r, 'marketGroupID'),
      parent_group_id: optionalInt(r, 'parentGroupID'),
      name: englishName(r),
    }),
  },
  {
    sdeTable: 'blueprints',
    model: Blueprint,
    toRow: (r) => ({
      id: requireInt(r, 'blueprintTypeID'),
      activities: jsonObject(r, 'activities'),
    }),
  },
];

function tableName(model: ModelStatic<Model>): string {
  return model.getTableName() as string;
}

function quoteId(name: string): string {
  return `\`${name}\``;
}

async function genxFetchLatestRelease(): Promise<ReleaseInfo> {
  const url = `${SDE_BASE_URL}/latest/`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} failed: HTTP ${res.status}`);
  const body = (await res.json()) as LatestReleaseRes;

  const { release, buildNumber, releaseDate, tables } = body;
  if (typeof release !== 'string' || !RELEASE_PATTERN.test(release)) {
    throw new Error(`Unexpected release in ${url}: ${String(release)}`);
  }
  if (!Number.isInteger(buildNumber)) {
    throw new Error(`Unexpected buildNumber in ${url}: ${String(buildNumber)}`);
  }
  const parsedDate = new Date(String(releaseDate));
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error(`Unexpected releaseDate in ${url}: ${String(releaseDate)}`);
  }

  const jsonlUrlByTable = new Map<string, string>();
  for (const spec of TABLES) {
    const jsonlUrl = tables?.[spec.sdeTable]?.jsonl?.url;
    if (typeof jsonlUrl !== 'string') {
      throw new Error(`Release ${release} has no JSONL file for ${spec.sdeTable}`);
    }
    jsonlUrlByTable.set(spec.sdeTable, jsonlUrl);
  }

  return {
    release,
    buildNumber: buildNumber as number,
    releaseDate: parsedDate,
    jsonlUrlByTable,
  };
}

async function genLoadedRelease(): Promise<SdeRelease | null> {
  return SdeRelease.findOne({ order: [['loaded_at', 'DESC']], logging: false });
}

/** Release files never change, so a file already on disk is reused. */
async function genxDownloadFile(url: string, filePath: string): Promise<'cached' | 'downloaded'> {
  if (fs.existsSync(filePath)) return 'cached';

  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: HTTP ${res.status}`);

  const partPath = `${filePath}.part`;
  // fetch decompresses the gzip response; the cast bridges the DOM and Node stream types.
  const body = Readable.fromWeb(res.body as unknown as NodeReadableStream<Uint8Array>);
  await pipeline(body, fs.createWriteStream(partPath));
  await fs.promises.rename(partPath, filePath);
  return 'downloaded';
}

async function genxReadTable(spec: TableSpec, filePath: string): Promise<Row[]> {
  const rows: Row[] = [];
  const seenIds = new Set<number>();
  const lines = readline.createInterface({
    input: fs.createReadStream(filePath, 'utf8'),
    crlfDelay: Infinity,
  });

  let lineNumber = 0;
  for await (const line of lines) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    try {
      const row = spec.toRow(JSON.parse(line) as SdeRecord);
      if (seenIds.has(row.id)) throw new Error(`duplicate id ${row.id}`);
      seenIds.add(row.id);
      rows.push(row);
    } catch (err) {
      throw new Error(`${path.basename(filePath)} line ${lineNumber}: ${(err as Error).message}`);
    }
  }

  if (rows.length === 0) throw new Error(`${path.basename(filePath)} has no records`);
  return rows;
}

async function genxRowCount(sequelize: Sequelize, table: string): Promise<number> {
  const [result] = await sequelize.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${quoteId(table)}`,
    { type: QueryTypes.SELECT, logging: false },
  );
  return Number(result?.n ?? 0);
}

async function genxDropTables(sequelize: Sequelize, tables: string[]): Promise<void> {
  if (tables.length === 0) return;
  await sequelize.query(`DROP TABLE IF EXISTS ${tables.map(quoteId).join(', ')}`, {
    logging: false,
  });
}

async function genxFillStagingTable(
  sequelize: Sequelize,
  table: string,
  rows: object[],
): Promise<void> {
  const staging = table + STAGING_SUFFIX;
  await genxDropTables(sequelize, [staging]);
  await sequelize.query(`CREATE TABLE ${quoteId(staging)} LIKE ${quoteId(table)}`, {
    logging: false,
  });

  const queryInterface = sequelize.getQueryInterface();
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    await queryInterface.bulkInsert(staging, rows.slice(i, i + INSERT_CHUNK_SIZE), {
      logging: false,
    });
  }
}

/** One RENAME TABLE statement is atomic in MySQL: readers see all old or all new tables. */
async function genxSwapInStagingTables(sequelize: Sequelize, tables: string[]): Promise<void> {
  const renames = tables.flatMap((table) => [
    `${quoteId(table)} TO ${quoteId(table + OLD_SUFFIX)}`,
    `${quoteId(table + STAGING_SUFFIX)} TO ${quoteId(table)}`,
  ]);
  await sequelize.query(`RENAME TABLE ${renames.join(', ')}`, { logging: false });
  await genxDropTables(
    sequelize,
    tables.map((table) => table + OLD_SUFFIX),
  );
}

async function genxPruneOldReleaseDirs(currentRelease: string): Promise<void> {
  const entries = await fs.promises.readdir(SDE_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && RELEASE_PATTERN.test(entry.name) && entry.name !== currentRelease) {
      await fs.promises.rm(path.join(SDE_DIR, entry.name), { recursive: true, force: true });
    }
  }
}

async function genxLoadLatestRelease(sequelize: Sequelize, cli: Cli): Promise<LoadSummary> {
  const latest = await genxFetchLatestRelease();
  const loaded = await genLoadedRelease();
  const latestLabel =
    `${latest.release} (build ${latest.buildNumber}, ${latest.releaseDate.toISOString()})`;
  log(`Latest SDE release: ${latestLabel}`);
  log(`Loaded SDE release: ${loaded ? loaded.release : 'none'}`);
  const summary: LoadSummary = {
    latestRelease: latest.release,
    previousRelease: loaded?.release ?? null,
    loaded: false,
  };
  if (loaded?.release === latest.release && !cli.force) {
    log('Already loaded. Use --force to reload.');
    return summary;
  }

  const releaseDir = path.join(SDE_DIR, latest.release);
  await fs.promises.mkdir(releaseDir, { recursive: true });

  const rowsByTable = new Map<string, Row[]>();
  for (const spec of TABLES) {
    const phases = createPhaseLine();
    log(spec.sdeTable);
    const filePath = path.join(releaseDir, `${spec.sdeTable}.jsonl`);
    phases.step(await genxDownloadFile(latest.jsonlUrlByTable.get(spec.sdeTable)!, filePath));
    const rows = await genxReadTable(spec, filePath);
    phases.step(`${rows.length} rows`);

    const table = tableName(spec.model);
    const liveCount = await genxRowCount(sequelize, table);
    phases.step(`${liveCount} now`);
    phases.end();
    if (rows.length < liveCount * MIN_ROW_RATIO && !cli.allowShrink) {
      throw new Error(
        `${spec.sdeTable}: ${rows.length} rows, ${liveCount} loaded now. ` +
          'Rerun with --allow-shrink if this is expected.',
      );
    }
    rowsByTable.set(table, rows);
  }

  const releaseTable = tableName(SdeRelease);
  const tables = [...rowsByTable.keys(), releaseTable];
  await genxDropTables(
    sequelize,
    tables.map((table) => table + OLD_SUFFIX),
  );

  try {
    const phases = createPhaseLine();
    log('Staging');
    for (const [table, rows] of rowsByTable) {
      await genxFillStagingTable(sequelize, table, rows);
      phases.step(table);
    }
    await genxFillStagingTable(sequelize, releaseTable, [
      {
        release: latest.release,
        build_number: latest.buildNumber,
        release_date: latest.releaseDate,
        loaded_at: new Date(),
      },
    ]);
    phases.step(releaseTable);
    phases.end();

    log('Swapping in staging tables');
    await genxSwapInStagingTables(sequelize, tables);
  } catch (err) {
    await genxDropTables(
      sequelize,
      tables.map((table) => table + STAGING_SUFFIX),
    ).catch(() => undefined);
    throw err;
  }

  await genxPruneOldReleaseDirs(latest.release);

  log(`SDE release ${latest.release} loaded. The server reloads it within 15 minutes.`);
  return {
    ...summary,
    loaded: true,
    rows: Object.fromEntries(
      TABLES.map((spec) => [spec.sdeTable, rowsByTable.get(tableName(spec.model))!.length]),
    ),
  };
}

async function run() {
  const cli = parseArgs(process.argv.slice(2));

  initDatabaseForSdeScript();
  const sequelize = Container.get(Sequelize);
  await sequelize.authenticate({ logging: false });

  await genxRunJob('sde', () => genxLoadLatestRelease(sequelize, cli));
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (Container.has(Sequelize)) await Container.get(Sequelize).close();
  });
