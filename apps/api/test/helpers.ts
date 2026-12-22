import { hashPassword } from '../src/auth/password.ts';
import { createApp } from '../src/app.ts';
import { openDatabase } from '../src/db/client.ts';
import { loadEnv } from '../src/env.ts';
import { createLogger } from '../src/lib/logger.ts';
import type { LLMProvider } from '../src/llm/provider.ts';
import type { InlineButton, TelegramClient } from '../src/telegram/client.ts';

export const PASSWORD = 'senha-de-teste-longa';
export const WEBHOOK_SECRET = 'segredo-webhook-de-teste-123';
let cachedHash: string | null = null;

export class FakeTelegram implements TelegramClient {
  sent: { chatId: string; text: string; buttons?: InlineButton[][] }[] = [];
  answered: { id: string; text?: string }[] = [];
  async sendMessage(chatId: string, text: string, buttons?: InlineButton[][]) {
    this.sent.push({ chatId, text, ...(buttons ? { buttons } : {}) });
  }
  async answerCallback(id: string, text?: string) {
    this.answered.push({ id, ...(text ? { text } : {}) });
  }
  last() {
    return this.sent[this.sent.length - 1];
  }
}

export async function setup(
  opts: { now?: Date; llm?: LLMProvider | null; mcpEnabled?: boolean } = {},
) {
  cachedHash ??= await hashPassword(PASSWORD);
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    AUTH_PASSWORD_HASH: cachedHash,
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    CRON_ENABLED: 'false',
    MCP_ENABLED: opts.mcpEnabled ? 'true' : 'false',
  });
  const { db, sqlite } = openDatabase(':memory:');
  const telegram = new FakeTelegram();
  let current = opts.now ?? new Date('2026-11-28T15:00:00Z');
  const { app, bot } = createApp({
    db,
    env,
    logger: createLogger({}, true),
    telegram,
    llm: opts.llm ?? null,
    now: () => current,
  });
  const setNow = (d: Date) => {
    current = d;
  };

  const raw = (path: string, init: RequestInit = {}) => app.request(path, init);
  const login = async () => {
    const res = await raw('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': `ip-${Math.random()}` },
      body: JSON.stringify({ password: PASSWORD }),
    });
    const body = (await res.json()) as { data: { token: string } };
    return body.data.token;
  };
  const token = await login();
  const call = async <T = unknown>(method: string, path: string, body?: unknown) => {
    const res = await raw(`/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const webhook = (update: unknown, secret = WEBHOOK_SECRET) =>
    raw('/webhooks/telegram', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify(update),
    });

  return { app, bot, db, sqlite, env, telegram, token, raw, call, login, webhook, setNow };
}

export type Ctx = Awaited<ReturnType<typeof setup>>;

/** Cadastros básicos: conta Itaú, cartão Nubank (fecha 3, vence 10), esposa e mãe. */
export async function seed(ctx: Ctx) {
  type R = { data: { id: string } };
  const itau = (await ctx.call<R>('POST', '/accounts', { name: 'Itaú', type: 'checking' })).body
    .data;
  const nubank = (
    await ctx.call<R>('POST', '/cards', {
      name: 'Nubank',
      closingDay: 3,
      dueDay: 10,
      limitCents: 500000,
    })
  ).body.data;
  const xp = (await ctx.call<R>('POST', '/cards', { name: 'XP', closingDay: 25, dueDay: 5 })).body
    .data;
  const wife = (await ctx.call<R>('POST', '/people', { name: 'Ana' })).body.data;
  const mom = (await ctx.call<R>('POST', '/people', { name: 'Maria' })).body.data;
  await ctx.call('POST', '/aliases', { entityType: 'person', entityId: wife.id, alias: 'esposa' });
  await ctx.call('POST', '/aliases', { entityType: 'person', entityId: mom.id, alias: 'mãe' });
  await ctx.call('POST', '/aliases', { entityType: 'card', entityId: nubank.id, alias: 'nubank' });
  const mercado = (await ctx.call<R>('POST', '/categories', { name: 'Mercado', kind: 'expense' }))
    .body.data;
  return { itau, nubank, xp, wife, mom, mercado };
}
