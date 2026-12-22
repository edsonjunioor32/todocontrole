import {
  AccountInput,
  AliasInput,
  CardInput,
  CategoryInput,
  normalizeAlias,
  PersonInput,
} from '@todocontrole/core';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { getConnInfo } from '@hono/node-server/conninfo';
import { z } from 'zod';
import { verifyPassword } from './auth/password.ts';
import { createSession, requireSession, revokeSession, type AuthVars } from './auth/sessions.ts';
import type { DB } from './db/client.ts';
import { accounts, aliases, cards, categories, channelConnections, people } from './db/schema.ts';
import type { Env } from './env.ts';
import type { LLMProvider } from './llm/provider.ts';
import type { Logger } from './lib/logger.ts';
import { RateLimiter } from './lib/rate-limit.ts';
import { HttpError, nowIso, randomCode, safeEqual } from './lib/util.ts';
import { crudRoutes } from './routes/crud.ts';
import { invoiceRoutes, receivableRoutes, transactionRoutes } from './routes/finance.ts';
import { parseBody } from './routes/validate.ts';
import { exportRoutes, importRoutes, transactionExtraRoutes } from './routes/data.ts';
import { expenseRoutes, reportRoutes, summaryRoutes } from './routes/insights.ts';
import { budgetRoutes, goalRoutes, recurrenceRoutes } from './routes/planning.ts';
import { mcpRoutes } from './mcp/server.ts';
import { getSelfPerson } from './services/finance.ts';
import type { TelegramClient } from './telegram/client.ts';
import { createPairingCode, TelegramBot, TelegramUpdate } from './telegram/bot.ts';

export interface AppDeps {
  db: DB;
  env: Env;
  logger: Logger;
  telegram: TelegramClient;
  llm: LLMProvider | null;
  now?: () => Date;
}

export function createApp(deps: AppDeps) {
  const { db, env, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const loginLimiter = new RateLimiter(5, 15 * 60 * 1000, () => now().getTime());
  const pairingLimiter = new RateLimiter(5, 60 * 60 * 1000, () => now().getTime());
  const webhookLimiter = new RateLimiter(120, 60 * 1000, () => now().getTime());
  const bot = new TelegramBot({
    db,
    ownerId: env.OWNER_ID,
    telegram: deps.telegram,
    llm: deps.llm,
    logger,
    now,
  });
  getSelfPerson(db, env.OWNER_ID);

  const origins = env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const app = new Hono<{ Variables: AuthVars }>();

  const clientIp = (c: Context<{ Variables: AuthVars }>): string => {
    if (env.TRUST_PROXY) {
      const xff =
        c.req.header('x-real-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
      if (xff) return xff;
    }
    try {
      return getConnInfo(c).remote.address ?? 'unknown';
    } catch {
      return 'unknown';
    }
  };

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    logger.error('unhandled', { error: err.name, path: c.req.path });
    return c.json({ error: 'erro interno' }, 500);
  });

  app.use(
    '*',
    secureHeaders({ referrerPolicy: 'no-referrer', crossOriginResourcePolicy: 'same-site' }),
  );
  app.use(
    '/api/*',
    cors({
      origin: (o) => (origins.includes(o) ? o : null),
      allowHeaders: ['authorization', 'content-type', 'idempotency-key'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  );

  app.get('/health', (c) => {
    const ok = db.$client.prepare('select 1 as ok').get() as { ok: number } | undefined;
    return c.json({ status: ok?.ok === 1 ? 'ok' : 'degraded', time: now().toISOString() });
  });

  // ---------- auth ----------
  const Login = z.object({ password: z.string().min(1).max(256) });
  app.post('/api/auth/login', async (c) => {
    const ip = clientIp(c);
    if (!loginLimiter.hit(ip)) return c.json({ error: 'muitas tentativas, tente mais tarde' }, 429);
    const { password } = await parseBody(c, Login);
    const ok = await verifyPassword(password, env.AUTH_PASSWORD_HASH);
    if (!ok) {
      logger.warn('auth.login_failed');
      return c.json({ error: 'senha inválida' }, 401);
    }
    loginLimiter.reset(ip);
    const s = createSession(
      db,
      env.OWNER_ID,
      env.SESSION_TTL_DAYS,
      now(),
      c.req.header('user-agent') ?? null,
    );
    return c.json({ data: { token: s.token, expiresAt: s.expiresAt } });
  });

  const api = new Hono<{ Variables: AuthVars }>();
  api.use('*', requireSession(db, now));

  api.post('/auth/logout', (c) => {
    revokeSession(db, c.get('ownerId'), c.get('sessionId'), now());
    return c.body(null, 204);
  });
  api.get('/auth/me', (c) => c.json({ data: { ownerId: c.get('ownerId') } }));

  // ---------- cadastros ----------
  api.route(
    '/accounts',
    crudRoutes(db, { name: 'accounts', table: accounts, create: AccountInput }),
  );
  api.route('/cards', crudRoutes(db, { name: 'cards', table: cards, create: CardInput }));
  api.route(
    '/categories',
    crudRoutes(db, { name: 'categories', table: categories, create: CategoryInput }),
  );
  api.route(
    '/people',
    crudRoutes(db, {
      name: 'people',
      table: people,
      create: PersonInput,
      beforeDelete: (row) => {
        if (row.isSelf) throw new HttpError(409, 'o titular não pode ser removido');
      },
    }),
  );
  api.route(
    '/aliases',
    crudRoutes(db, {
      name: 'aliases',
      table: aliases,
      create: AliasInput,
      beforeWrite: (data, ownerId) => {
        if (typeof data.alias !== 'string') return;
        const norm = normalizeAlias(data.alias);
        const dup = db
          .select({ id: aliases.id })
          .from(aliases)
          .where(
            and(
              eq(aliases.ownerId, ownerId),
              eq(aliases.entityType, String(data.entityType)),
              eq(aliases.aliasNormalized, norm),
              isNull(aliases.deletedAt),
            ),
          )
          .get();
        if (dup) throw new HttpError(409, 'apelido já usado para este tipo');
        data.aliasNormalized = norm;
      },
    }),
  );

  api.route('/transactions', transactionExtraRoutes(db));
  api.route('/transactions', transactionRoutes(db, now));
  api.route('/budgets', budgetRoutes(db, now));
  api.route('/goals', goalRoutes(db, now));
  api.route('/recurrences', recurrenceRoutes(db, now));
  api.route('/reports', reportRoutes(db));
  api.route('/summary', summaryRoutes(db, now));
  api.route('/expenses', expenseRoutes(db, now));
  api.route('/export', exportRoutes(db, now));
  api.route('/import', importRoutes(db, now));
  api.route('/invoices', invoiceRoutes(db, now));
  api.route('/receivables', receivableRoutes(db));

  // ---------- Telegram (lado do app) ----------
  api.post('/telegram/pairing-code', (c) => {
    if (!pairingLimiter.hit(c.get('ownerId'))) return c.json({ error: 'muitas requisições' }, 429);
    const code = randomCode(8);
    const { expiresAt } = createPairingCode(db, c.get('ownerId'), code, now());
    return c.json({ data: { code, expiresAt } }, 201);
  });
  api.get('/telegram/status', (c) => {
    const conn = db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.ownerId, c.get('ownerId')),
          eq(channelConnections.channel, 'telegram'),
          eq(channelConnections.status, 'active'),
          isNull(channelConnections.deletedAt),
        ),
      )
      .orderBy(desc(channelConnections.linkedAt))
      .get();
    return c.json({
      data: {
        linked: Boolean(conn),
        chatId: conn?.externalId ?? null,
        linkedAt: conn?.linkedAt ?? null,
      },
    });
  });
  api.delete('/telegram/connection', (c) => {
    const r = db
      .update(channelConnections)
      .set({ status: 'revoked', updatedAt: nowIso() })
      .where(
        and(
          eq(channelConnections.ownerId, c.get('ownerId')),
          eq(channelConnections.channel, 'telegram'),
        ),
      )
      .run();
    return c.json({ data: { revoked: r.changes } });
  });

  app.route('/api', api);

  // ---------- MCP remoto (desligado salvo MCP_ENABLED=true) ----------
  if (env.MCP_ENABLED) {
    app.route(
      '/mcp',
      mcpRoutes({
        db,
        ownerId: env.OWNER_ID,
        logger,
        now,
        clientIp: (headers) =>
          env.TRUST_PROXY
            ? (headers.get('x-real-ip') ??
              headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
              'unknown')
            : 'unknown',
      }),
    );
  }

  // ---------- webhook ----------
  app.post('/webhooks/telegram', async (c) => {
    const secret = env.TELEGRAM_WEBHOOK_SECRET;
    const given = c.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (!secret || !safeEqual(given, secret)) return c.json({ error: 'não autorizado' }, 401);
    if (!webhookLimiter.hit('telegram')) return c.json({ error: 'muitas requisições' }, 429);
    const parsed = TelegramUpdate.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: true, ignored: true });
    try {
      const result = await bot.handle(parsed.data);
      return c.json({ ok: true, result });
    } catch (err) {
      // 200 evita que o Telegram reenvie em loop; o update já foi registrado
      logger.error('telegram.handle_failed', {
        error: err instanceof Error ? err.name : 'unknown',
      });
      return c.json({ ok: true, result: 'error' });
    }
  });

  return { app, bot };
}
