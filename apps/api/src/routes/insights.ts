import { ISODateSchema, REPORT_GROUP_BY, toSaoPauloDate } from '@todocontrole/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthVars } from '../auth/sessions.ts';
import type { DB } from '../db/client.ts';
import { HttpError } from '../lib/util.ts';
import {
  dashboardSummary,
  monthlyExpenses,
  reportDrilldown,
  reportSummary,
} from '../services/insights.ts';
import { monthParam } from './planning.ts';

type App = Hono<{ Variables: AuthVars }>;

const ReportQuery = z
  .object({
    from: ISODateSchema,
    to: ISODateSchema,
    groupBy: z.enum(REPORT_GROUP_BY).default('category'),
    key: z.string().min(1).max(64).optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'from deve ser anterior a to' });

function query(raw: Record<string, string>) {
  const r = ReportQuery.safeParse(raw);
  if (!r.success)
    throw new HttpError(
      422,
      r.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; '),
    );
  return r.data;
}

export function reportRoutes(db: DB): App {
  const app: App = new Hono();
  app.get('/summary', (c) => {
    const q = query(c.req.query());
    return c.json({ data: reportSummary(db, c.get('ownerId'), q.from, q.to, q.groupBy) });
  });
  app.get('/drilldown', (c) => {
    const q = query(c.req.query());
    if (!q.key) throw new HttpError(422, 'key: obrigatório');
    return c.json({ data: reportDrilldown(db, c.get('ownerId'), q.from, q.to, q.groupBy, q.key) });
  });
  return app;
}

export function summaryRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  app.get('/', (c) => {
    const today = toSaoPauloDate(now());
    const month = monthParam(c.req.query('month'), today.slice(0, 7));
    return c.json({ data: dashboardSummary(db, c.get('ownerId'), month, today) });
  });
  return app;
}

const MonthlyQuery = z.object({
  cardId: z.string().min(1).max(64).optional(),
  categoryId: z.string().min(1).max(64).optional(),
  source: z.enum(['all', 'cards', 'accounts']).optional(),
});

export function expenseRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  app.get('/monthly', (c) => {
    const today = toSaoPauloDate(now());
    const month = monthParam(c.req.query('month'), today.slice(0, 7));
    const parsed = MonthlyQuery.safeParse(c.req.query());
    if (!parsed.success) throw new HttpError(422, 'parâmetros inválidos');
    return c.json({
      data: monthlyExpenses(db, c.get('ownerId'), { month, ...parsed.data }, today),
    });
  });
  return app;
}
