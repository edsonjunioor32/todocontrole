import {
  BudgetInput,
  GoalContributionInput,
  GoalInput,
  MonthSchema,
  RecurrenceInput,
  toSaoPauloDate,
  type RecurrenceInputT,
} from '@todocontrole/core';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AuthVars } from '../auth/sessions.ts';
import type { DB } from '../db/client.ts';
import {
  accounts,
  budgets,
  cards,
  categories,
  goalContributions,
  goals,
  people,
  recurrences,
} from '../db/schema.ts';
import { audit, HttpError, newId, nowIso } from '../lib/util.ts';
import type { Tx } from '../services/finance.ts';
import {
  budgetsStatus,
  checkRecurrenceSplits,
  endRecurrence,
  readRecurrenceSchedule,
  reconcileRecurrenceSchedule,
  runRecurrences,
} from '../services/planning.ts';
import { crudRoutes } from './crud.ts';
import { parseBody } from './validate.ts';

type App = Hono<{ Variables: AuthVars }>;

function assertOwned(
  db: DB,
  ownerId: string,
  table: typeof accounts | typeof cards | typeof categories,
  id: string | null | undefined,
  label: string,
) {
  if (!id) return;
  const t = table as typeof accounts;
  const row = db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.id, id), eq(t.ownerId, ownerId), isNull(t.deletedAt)))
    .get();
  if (!row) throw new HttpError(404, `${label} não encontrado`);
}

export function monthParam(raw: string | undefined, fallback: string): string {
  const month = raw ?? fallback;
  if (!MonthSchema.safeParse(month).success) throw new HttpError(422, 'month deve ser YYYY-MM');
  return month;
}

export function budgetRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  app.get('/status', (c) => {
    const month = monthParam(c.req.query('month'), toSaoPauloDate(now()).slice(0, 7));
    return c.json({ data: budgetsStatus(db, c.get('ownerId'), month) });
  });
  app.route(
    '/',
    crudRoutes(db, {
      name: 'budgets',
      table: budgets,
      create: BudgetInput,
      beforeWrite: (data, ownerId) => {
        if (data.categoryId === undefined && data.month === undefined) return;
        if (typeof data.categoryId !== 'string' || typeof data.month !== 'string')
          throw new HttpError(422, 'informe categoryId e month juntos');
        assertOwned(db, ownerId, categories, data.categoryId, 'categoria');
        const same = and(eq(budgets.categoryId, data.categoryId), eq(budgets.month, data.month));
        const active = db
          .select({ id: budgets.id })
          .from(budgets)
          .where(and(same, isNull(budgets.deletedAt)))
          .get();
        if (active) throw new HttpError(409, 'já existe orçamento para esta categoria e mês');
        // o índice único não considera exclusão lógica: libera a vaga de um orçamento removido
        db.delete(budgets)
          .where(and(same, eq(budgets.ownerId, ownerId), isNotNull(budgets.deletedAt)))
          .run();
      },
    }),
  );
  return app;
}

export function goalRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  const withProgress = (g: typeof goals.$inferSelect) => ({
    ...g,
    progressPercent:
      g.targetCents > 0 ? Math.round((g.currentCents * 10000) / g.targetCents) / 100 : 0,
  });

  app.get('/', (c) => {
    const ownerId = c.get('ownerId');
    const rows = db
      .select()
      .from(goals)
      .where(and(eq(goals.ownerId, ownerId), isNull(goals.deletedAt)))
      .all();
    const contribs =
      rows.length === 0
        ? []
        : db
            .select()
            .from(goalContributions)
            .where(
              and(
                inArray(
                  goalContributions.goalId,
                  rows.map((r) => r.id),
                ),
                isNull(goalContributions.deletedAt),
              ),
            )
            .orderBy(goalContributions.date)
            .all();
    return c.json({
      data: rows.map((g) => ({
        ...withProgress(g),
        contributions: contribs.filter((x) => x.goalId === g.id),
      })),
    });
  });

  app.post('/:id/contributions', async (c) => {
    const ownerId = c.get('ownerId');
    const goal = db
      .select()
      .from(goals)
      .where(
        and(eq(goals.id, c.req.param('id')), eq(goals.ownerId, ownerId), isNull(goals.deletedAt)),
      )
      .get();
    if (!goal) throw new HttpError(404, 'meta não encontrada');
    const p = await parseBody(c, GoalContributionInput);
    const next = goal.currentCents + p.amountCents;
    if (next < 0) throw new HttpError(422, 'resgate maior que o valor guardado');
    db.transaction((tx) => {
      tx.insert(goalContributions)
        .values({
          id: newId(),
          ownerId,
          goalId: goal.id,
          amountCents: p.amountCents,
          date: p.date ?? toSaoPauloDate(now()),
          note: p.note ?? null,
        })
        .run();
      tx.update(goals)
        .set({ currentCents: next, updatedAt: nowIso() })
        .where(eq(goals.id, goal.id))
        .run();
      audit(tx, ownerId, 'web', 'goals', goal.id, 'contribution', goal, {
        amountCents: p.amountCents,
      });
    });
    return c.json({ data: withProgress({ ...goal, currentCents: next }) }, 201);
  });

  app.route(
    '/',
    crudRoutes(db, {
      name: 'goals',
      table: goals,
      create: GoalInput,
      beforeWrite: (data, ownerId) =>
        assertOwned(db, ownerId, accounts, data.accountId as string | null | undefined, 'conta'),
    }),
  );
  return app;
}

type RecRow = typeof recurrences.$inferSelect;
const serialize = ({ splitsJson, rule, ...r }: RecRow) => ({
  ...r,
  rule: readRecurrenceSchedule(rule).rule,
  splits: JSON.parse(splitsJson) as unknown,
});

export function recurrenceRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  const find = (ownerId: string, id: string, conn: DB | Tx = db) => {
    const row = conn
      .select()
      .from(recurrences)
      .where(
        and(
          eq(recurrences.id, id),
          eq(recurrences.ownerId, ownerId),
          isNull(recurrences.deletedAt),
        ),
      )
      .get();
    if (!row) throw new HttpError(404, 'recorrência não encontrada');
    return row;
  };
  const check = (ownerId: string, r: RecurrenceInputT) => {
    checkRecurrenceSplits(r.estimatedCents, r.splits);
    assertOwned(db, ownerId, accounts, r.accountId, 'conta');
    assertOwned(db, ownerId, cards, r.cardId, 'cartão');
    assertOwned(db, ownerId, categories, r.categoryId, 'categoria');
    const ids = [...new Set(r.splits.map((s) => s.personId))];
    if (ids.length > 0) {
      const found = db
        .select({ id: people.id })
        .from(people)
        .where(and(eq(people.ownerId, ownerId), inArray(people.id, ids), isNull(people.deletedAt)))
        .all();
      if (found.length !== ids.length) throw new HttpError(422, 'pessoa do split não encontrada');
    }
  };
  const columns = (r: RecurrenceInputT) => ({
    description: r.description,
    type: r.type,
    rule: JSON.stringify(r.rule),
    estimatedCents: r.estimatedCents,
    accountId: r.accountId ?? null,
    cardId: r.cardId ?? null,
    categoryId: r.categoryId ?? null,
    splitsJson: JSON.stringify(r.splits),
    startDate: r.startDate,
    endDate: r.endDate ?? null,
  });

  app.get('/', (c) => {
    const rows = db
      .select()
      .from(recurrences)
      .where(and(eq(recurrences.ownerId, c.get('ownerId')), isNull(recurrences.deletedAt)))
      .all();
    return c.json({ data: rows.map(serialize) });
  });

  app.post('/run', (c) => {
    const r = runRecurrences(db, c.get('ownerId'), toSaoPauloDate(now()), 'web');
    return c.json({ data: r });
  });

  app.get('/:id', (c) => c.json({ data: serialize(find(c.get('ownerId'), c.req.param('id'))) }));

  app.post('/', async (c) => {
    const ownerId = c.get('ownerId');
    const input = await parseBody(c, RecurrenceInput);
    check(ownerId, input);
    const id = newId();
    db.insert(recurrences)
      .values({ id, ownerId, ...columns(input) })
      .run();
    const row = find(ownerId, id);
    audit(db, ownerId, 'web', 'recurrences', id, 'create', undefined, row);
    return c.json({ data: serialize(row) }, 201);
  });

  app.patch('/:id', async (c) => {
    const ownerId = c.get('ownerId');
    const id = c.req.param('id');
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new HttpError(422, 'dados inválidos');
    const today = toSaoPauloDate(now());
    const after = db.transaction(
      (tx) => {
        const before = find(ownerId, id, tx);
        const current = serialize(before);
        const parsed = RecurrenceInput.safeParse({ ...current, ...raw });
        if (!parsed.success)
          throw new HttpError(
            422,
            parsed.error.issues
              .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
              .join('; '),
          );
        check(ownerId, parsed.data);
        const fields = columns(parsed.data);
        const scheduleChanged =
          fields.rule !== JSON.stringify(current.rule) ||
          fields.startDate !== current.startDate ||
          fields.endDate !== current.endDate;
        const { generateFrom } = readRecurrenceSchedule(before.rule);
        // A data de vigência fica no JSON existente e não faz parte da regra pública.
        const rule = JSON.stringify({
          ...parsed.data.rule,
          generateFrom: scheduleChanged ? today : generateFrom,
        });
        const updated = { ...before, ...fields, rule, updatedAt: nowIso() };
        tx.update(recurrences)
          .set({ ...fields, rule, updatedAt: updated.updatedAt })
          .where(eq(recurrences.id, id))
          .run();
        if (scheduleChanged) reconcileRecurrenceSchedule(tx, updated, today, 'web');
        const row = find(ownerId, id, tx);
        audit(tx, ownerId, 'web', 'recurrences', id, 'update', before, row);
        return row;
      },
      { behavior: 'immediate' },
    );
    return c.json({ data: serialize(after) });
  });

  app.delete('/:id/occurrences/:transactionId', (c) => {
    const scope = c.req.query('scope');
    if (scope !== 'this' && scope !== 'following') throw new HttpError(422, 'scope inválido');
    const ownerId = c.get('ownerId');
    const id = c.req.param('id');
    const occurrenceId = c.req.param('transactionId');
    const deleted = db.transaction(
      (tx) => endRecurrence(tx, find(ownerId, id, tx), { occurrenceId, scope }, 'web'),
      { behavior: 'immediate' },
    );
    return c.json({ data: { deleted } });
  });

  app.delete('/:id', (c) => {
    const ownerId = c.get('ownerId');
    const id = c.req.param('id');
    const today = toSaoPauloDate(now());
    db.transaction((tx) => endRecurrence(tx, find(ownerId, id, tx), { today }, 'web'), {
      behavior: 'immediate',
    });
    return c.body(null, 204);
  });

  return app;
}
