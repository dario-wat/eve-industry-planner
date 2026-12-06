import 'reflect-metadata';
import 'dotenv/config';

import cors from 'cors';
import https from 'https';
import fs from 'fs';
import express from 'express';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import { Sequelize } from 'sequelize';
import Container from 'typedi';
import { initDatabase } from './loaders/initDatabase';
import Controllers from './loaders/Controllers';
import EveSdeData from './core/sde/EveSdeData';
import { hoursToMilliseconds, minutesToMilliseconds } from 'date-fns';
import initSessionStore from './loaders/initSessionStore';

const SDE_RELEASE_CHECK_MS = minutesToMilliseconds(15);

function startSdeReleaseCheck(sdeData: EveSdeData): void {
  setInterval(() => {
    sdeData.genReloadIfNewRelease().then((reloaded) => {
      if (reloaded) {
        console.log(`SDE release ${sdeData.release} loaded`);
      }
    }).catch((error) => {
      console.error('SDE reload failed, keeping the loaded release:', error);
    });
  }, SDE_RELEASE_CHECK_MS);
}

async function connectToDatabase(
  sequelize: Sequelize,
): Promise<void> {
  try {
    await sequelize.authenticate();
  } catch (error) {
    console.error('Unable to connect to the database: ', error);
    process.exit(1);
  }
  console.log('Connected to MySQL.');
  await sequelize.sync({ alter: true });
}

async function init() {
  const useHttps = process.env.USE_HTTPS_LOCAL === '1';

  initDatabase();

  // Needs to be called after database init
  const sequelize = Container.get(Sequelize);

  await connectToDatabase(sequelize);
  console.log(
    `DB ${process.env.DATABASE_HOST}:${process.env.DATABASE_PORT}/${process.env.DATABASE_NAME}`,
  );

  // Needs to be called after the database init
  console.log('Loading EVE SDE data');
  const heapBefore = process.memoryUsage().heapUsed;
  const sdeData = await EveSdeData.init();
  Container.set(EveSdeData, sdeData);
  // Approximate: includes whatever else was allocated, minus anything collected meanwhile.
  const sdeMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
  console.log(`SDE data loaded: release ${sdeData.release ?? 'unknown'}, ${sdeMb.toFixed(1)} MB`);
  startSdeReleaseCheck(sdeData);

  const app = express();

  const sequelizeSessionStore = await initSessionStore(sequelize);
  app.use(session({
    secret: process.env.SESSION_SECRET!,
    store: sequelizeSessionStore,
    resave: false,
    saveUninitialized: true,
    cookie: {
      secure: useHttps,
      maxAge: hoursToMilliseconds(7 * 24),
      sameSite: useHttps ? 'none' : undefined,
    },
  }))

  app.use(cookieParser());
  app.use(cors({
    origin: process.env.CLIENT_DOMAIN!,
    credentials: true,
  }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  // Enable trust for the X-Forwarded-Proto header
  app.set('trust proxy', true);

  // Initialize all controllers.
  Container.get(Controllers).init(app);

  // Catch all errors
  process.on('unhandledRejection', (reason: string) => {
    console.error('Unhandled Promise Rejection:', reason);
  });

  const port = process.env.PORT || process.env.SERVER_PORT!;
  if (useHttps) {
    const options = {
      key: fs.readFileSync('localhost.key'),
      cert: fs.readFileSync('localhost.crt'),
    };

    const serverHTTPS = https.createServer(options, app);
    serverHTTPS.listen(port, () => {
      console.log(`HTTPS server running at https://localhost:${port}/`);
    });
  } else {
    app.listen(port, () => {
      console.log(`API server listening on port ${port}`);
    });
  }
}

init();