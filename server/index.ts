import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { createMailer } from './mail.ts';

const port = Number(process.env.PORT ?? 3000);
const baseUrl = (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
const dbPath = process.env.DATABASE_PATH ?? 'data/household.db';

// Lets anyone in by name, so it takes both an explicit setting and a server that is not the real one.
const devSignIn = process.env.DEV_SIGNIN === '1' && process.env.NODE_ENV !== 'production';

mkdirSync(dirname(dbPath), { recursive: true });
const app = createApp({
  db: openDb(dbPath),
  baseUrl,
  sendMail: createMailer(process.env.SMTP_URL, process.env.MAIL_FROM ?? 'HomeSweetHome <home@localhost>'),
  trustProxy: process.env.TRUST_PROXY === '1',
  devSignIn,
});

app.use('*', serveStatic({ root: './dist' }));
app.get('*', serveStatic({ path: './dist/index.html' }));

// While developing, phones come in through Vite, so the API itself stays on this computer.
serve({ fetch: app.fetch, port, hostname: devSignIn ? 'localhost' : undefined }, () => console.log(`HomeSweetHome is running at ${baseUrl}`));

// Open screens keep a connection for live updates, so waiting for them to close would never end.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
