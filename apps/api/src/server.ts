import { serve } from '@hono/node-server';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createApp } from './app.ts';
import { startCron } from './cron.ts';
import { openDatabase } from './db/client.ts';
import { loadEnv } from './env.ts';
import { createLogger } from './lib/logger.ts';
import { OpenAICompatibleProvider } from './llm/provider.ts';
import { HttpTelegramClient, NoopTelegramClient } from './telegram/client.ts';

const env = loadEnv();
const logger = createLogger({ service: 'todocontrole-api' });
if (env.DATABASE_PATH !== ':memory:')
  mkdirSync(path.dirname(env.DATABASE_PATH), { recursive: true });
const { db, sqlite } = openDatabase(env.DATABASE_PATH);

const llm =
  env.LLM_BASE_URL && env.LLM_MODEL
    ? new OpenAICompatibleProvider({
        baseUrl: env.LLM_BASE_URL,
        model: env.LLM_MODEL,
        timeoutMs: env.LLM_TIMEOUT_MS,
        ...(env.LLM_API_KEY ? { apiKey: env.LLM_API_KEY } : {}),
      })
    : null;
const telegram = env.TELEGRAM_BOT_TOKEN
  ? new HttpTelegramClient(env.TELEGRAM_BOT_TOKEN)
  : new NoopTelegramClient();

const { app } = createApp({ db, env, logger, telegram, llm });
const stopCron = env.CRON_ENABLED ? startCron(db, env.OWNER_ID, logger, telegram) : () => {};

const server = serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (info) => {
  logger.info('server.started', {
    port: info.port,
    llm: Boolean(llm),
    telegram: Boolean(env.TELEGRAM_BOT_TOKEN),
  });
});

function shutdown(signal: string) {
  logger.info('server.stopping', { signal });
  stopCron();
  server.close(() => {
    sqlite.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
