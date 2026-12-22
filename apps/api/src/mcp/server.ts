import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  applyReceivablePayment,
  BudgetInput,
  CentsSchema,
  GoalContributionInput,
  GoalInput,
  Id,
  ISODateSchema,
  MonthSchema,
  PositiveCents,
  REPORT_GROUP_BY,
  SplitShareSchema,
  toSaoPauloDate,
  TransactionInput,
} from '@todocontrole/core';
import { and, desc, eq, gte, isNull, like, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { DB } from '../db/client.ts';
import {
  accounts,
  budgets,
  cards,
  categories,
  goalContributions,
  goals,
  invoices,
  people,
  receivablePayments,
  receivables,
  recurrences,
  transactions,
} from '../db/schema.ts';
import type { Logger } from '../lib/logger.ts';
import { RateLimiter } from '../lib/rate-limit.ts';
import { audit, HttpError, newId, nowIso, sha256, type Actor } from '../lib/util.ts';
import {
  createTransaction,
  invoiceSummary,
  recomputeCarry,
  resolvePaymentId,
  splitsOf,
  type InvoiceSummary,
} from '../services/finance.ts';
import { dashboardSummary, endOf, reportSummary } from '../services/insights.ts';
import { budgetsStatus, readRecurrenceSchedule } from '../services/planning.ts';
import { authenticateMcpToken, type McpClient } from './tokens.ts';

interface McpDeps {
  db: DB;
  ownerId: string;
  logger: Logger;
  now: () => Date;
  clientIp: (headers: Headers) => string;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
});

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
// Sobrescrevem valores existentes (update/upsert): destrutivas para o cliente.
const DESTRUCTIVE_WRITE_ANNOTATIONS = { ...WRITE_ANNOTATIONS, destructiveHint: true } as const;

const IdempotencyKey = z
  .string()
  .regex(/^[\x21-\x2b\x2d-\x7e]{1,128}$/, 'idempotency_key inválida (sem espaços)')
  .describe('Chave única da operação; repetir a mesma chamada não duplica o lançamento.');

/** ID determinístico com prefixo da chave e sufixo do payload (conflito = 409). */
function deterministicId(kind: string, key: string, payload: unknown): string {
  return `mcp-${kind}-${sha256(key).slice(0, 24)}.${sha256(JSON.stringify(payload)).slice(0, 16)}`;
}

function leanTransaction(t: typeof transactions.$inferSelect) {
  return {
    id: t.id,
    type: t.type,
    description: t.description,
    amountCents: t.amountCents,
    date: t.date,
    accountId: t.accountId,
    cardId: t.cardId,
    invoiceId: t.invoiceId,
    categoryId: t.categoryId,
    status: t.status,
    installmentNumber: t.installmentNumber,
    installmentCount: t.installmentCount,
    source: t.source,
    note: t.note,
  };
}

function leanInvoice(s: InvoiceSummary, cardName: string) {
  return {
    id: s.invoice.id,
    cardId: s.invoice.cardId,
    cardName,
    referenceMonth: s.invoice.referenceMonth,
    closingDate: s.invoice.closingDate,
    dueDate: s.invoice.dueDate,
    status: s.status,
    totalCents: s.totalCents,
    paidCents: s.paidCents,
    payableCents: s.payableCents,
    ownerCents: s.ownerCents,
    byPerson: s.byPerson,
    daysToClosing: s.daysToClosing,
    daysToDue: s.daysToDue,
  };
}

function leanGoal(g: typeof goals.$inferSelect) {
  return {
    id: g.id,
    name: g.name,
    targetCents: g.targetCents,
    currentCents: g.currentCents,
    deadline: g.deadline,
    accountId: g.accountId,
    progressPercent:
      g.targetCents > 0 ? Math.round((g.currentCents * 10000) / g.targetCents) / 100 : 0,
  };
}

export function buildMcpServer(deps: McpDeps, client: McpClient): McpServer {
  const { db, ownerId, logger } = deps;
  const actor: Actor = `mcp:${client.name}`;
  const today = () => toSaoPauloDate(deps.now());
  const currentMonth = () => today().slice(0, 7);
  const server = new McpServer({ name: 'todocontrole', version: '2.0.0' });

  // Erros de domínio viram erro de tool legível; o resto é logado sem detalhes.
  const guard =
    <A>(fn: (args: A) => unknown) =>
    async (args: A): Promise<ToolResult> => {
      try {
        return ok(await fn(args));
      } catch (err) {
        if (err instanceof HttpError) {
          return { content: [{ type: 'text', text: err.message }], isError: true };
        }
        if (err instanceof z.ZodError) {
          const msg = err.issues
            .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
            .join('; ');
          return { content: [{ type: 'text', text: msg }], isError: true };
        }
        logger.error('mcp.tool_failed', {
          client: client.name,
          error: err instanceof Error ? err.name : 'unknown',
        });
        return { content: [{ type: 'text', text: 'erro interno' }], isError: true };
      }
    };

  const assertOwned = (
    table: typeof accounts | typeof categories,
    id: string | null | undefined,
    label: string,
  ) => {
    if (!id) return;
    const row = db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, id), eq(table.ownerId, ownerId), isNull(table.deletedAt)))
      .get();
    if (!row) throw new HttpError(404, `${label} não encontrada`);
  };

  const cardNames = () =>
    new Map(
      db
        .select({ id: cards.id, name: cards.name })
        .from(cards)
        .where(eq(cards.ownerId, ownerId))
        .all()
        .map((c) => [c.id, c.name]),
    );

  // ---------- leitura (escopo read e read_write) ----------
  server.registerTool(
    'summary_month',
    {
      description:
        'Resumo do mês: saldos das contas, gasto do titular, faturas abertas, valores a receber por pessoa e projeção do mês seguinte. Valores em centavos.',
      inputSchema: { month: MonthSchema.optional().describe('YYYY-MM; padrão: mês atual') },
      annotations: READ_ANNOTATIONS,
    },
    guard(({ month }: { month?: string }) =>
      dashboardSummary(db, ownerId, month ?? currentMonth(), today()),
    ),
  );

  server.registerTool(
    'transactions_list',
    {
      description:
        'Lista lançamentos com filtros (mês ou período, categoria, conta, cartão, tipo, texto na descrição). Limite padrão 50, teto 200.',
      inputSchema: {
        month: MonthSchema.optional(),
        from: ISODateSchema.optional(),
        to: ISODateSchema.optional(),
        categoryId: Id.optional(),
        accountId: Id.optional(),
        cardId: Id.optional(),
        type: z.enum(['income', 'expense', 'transfer', 'invoice_payment', 'refund']).optional(),
        text: z.string().min(1).max(100).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: READ_ANNOTATIONS,
    },
    guard((a) => {
      const conds = [eq(transactions.ownerId, ownerId), isNull(transactions.deletedAt)];
      if (a.month) conds.push(like(transactions.date, `${a.month}-%`));
      if (a.from) conds.push(gte(transactions.date, a.from));
      if (a.to) conds.push(lte(transactions.date, a.to));
      if (a.categoryId) conds.push(eq(transactions.categoryId, a.categoryId));
      if (a.accountId) conds.push(eq(transactions.accountId, a.accountId));
      if (a.cardId) conds.push(eq(transactions.cardId, a.cardId));
      if (a.type) conds.push(eq(transactions.type, a.type));
      if (a.text) conds.push(like(transactions.description, `%${a.text}%`));
      const rows = db
        .select()
        .from(transactions)
        .where(and(...conds))
        .orderBy(desc(transactions.date), desc(transactions.createdAt))
        .limit(a.limit)
        .all();
      const splits = splitsOf(
        db,
        rows.map((r) => r.id),
      );
      return rows.map((r) => ({
        ...leanTransaction(r),
        splits: splits
          .filter((s) => s.transactionId === r.id)
          .map((s) => ({ personId: s.personId, amountCents: s.amountCents })),
      }));
    }),
  );

  server.registerTool(
    'invoices_list',
    {
      description:
        'Faturas de cartão com fechamento, vencimento, status calculado, total, pago e saldo a pagar (centavos).',
      inputSchema: {
        cardId: Id.optional(),
        limit: z.number().int().min(1).max(100).default(24),
      },
      annotations: READ_ANNOTATIONS,
    },
    guard((a) => {
      const names = cardNames();
      const rows = db
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(
            eq(invoices.ownerId, ownerId),
            isNull(invoices.deletedAt),
            ...(a.cardId ? [eq(invoices.cardId, a.cardId)] : []),
          ),
        )
        .orderBy(desc(invoices.dueDate))
        .limit(a.limit)
        .all();
      return rows.map((r) => {
        const s = invoiceSummary(db, ownerId, r.id, today());
        return leanInvoice(s, names.get(s.invoice.cardId) ?? '');
      });
    }),
  );

  server.registerTool(
    'invoice_get',
    {
      description: 'Detalhe de uma fatura: totais, saldo a pagar, divisão por pessoa e itens.',
      inputSchema: { id: Id },
      annotations: READ_ANNOTATIONS,
    },
    guard(({ id }: { id: string }) => {
      const s = invoiceSummary(db, ownerId, id, today());
      return {
        ...leanInvoice(s, cardNames().get(s.invoice.cardId) ?? ''),
        items: s.items.map(leanTransaction),
      };
    }),
  );

  server.registerTool(
    'accounts_list',
    {
      description: 'Contas cadastradas.',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() =>
      db
        .select({
          id: accounts.id,
          name: accounts.name,
          type: accounts.type,
          openingBalanceCents: accounts.openingBalanceCents,
          archived: accounts.archived,
        })
        .from(accounts)
        .where(and(eq(accounts.ownerId, ownerId), isNull(accounts.deletedAt)))
        .all(),
    ),
  );

  server.registerTool(
    'cards_list',
    {
      description: 'Cartões cadastrados, com limite, fechamento e vencimento.',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() =>
      db
        .select({
          id: cards.id,
          name: cards.name,
          brand: cards.brand,
          limitCents: cards.limitCents,
          closingDay: cards.closingDay,
          dueDay: cards.dueDay,
          paymentAccountId: cards.paymentAccountId,
          archived: cards.archived,
        })
        .from(cards)
        .where(and(eq(cards.ownerId, ownerId), isNull(cards.deletedAt)))
        .all(),
    ),
  );

  server.registerTool(
    'categories_list',
    {
      description: 'Categorias de receita e despesa.',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() =>
      db
        .select({
          id: categories.id,
          name: categories.name,
          parentId: categories.parentId,
          kind: categories.kind,
        })
        .from(categories)
        .where(and(eq(categories.ownerId, ownerId), isNull(categories.deletedAt)))
        .all(),
    ),
  );

  server.registerTool(
    'people_list',
    {
      description: 'Pessoas do rateio (sem chave Pix).',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() =>
      db
        .select({ id: people.id, name: people.name, isSelf: people.isSelf })
        .from(people)
        .where(and(eq(people.ownerId, ownerId), isNull(people.deletedAt)))
        .all(),
    ),
  );

  server.registerTool(
    'budgets_status',
    {
      description: 'Orçamentos do mês com limite, gasto do titular e percentual usado.',
      inputSchema: { month: MonthSchema.optional() },
      annotations: READ_ANNOTATIONS,
    },
    guard(({ month }: { month?: string }) => budgetsStatus(db, ownerId, month ?? currentMonth())),
  );

  server.registerTool(
    'goals_list',
    {
      description: 'Metas com progresso e contribuições.',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() => {
      const rows = db
        .select()
        .from(goals)
        .where(and(eq(goals.ownerId, ownerId), isNull(goals.deletedAt)))
        .all();
      return rows.map((g) => ({
        ...leanGoal(g),
        contributions: db
          .select({
            id: goalContributions.id,
            amountCents: goalContributions.amountCents,
            date: goalContributions.date,
            note: goalContributions.note,
          })
          .from(goalContributions)
          .where(and(eq(goalContributions.goalId, g.id), isNull(goalContributions.deletedAt)))
          .orderBy(goalContributions.date)
          .all(),
      }));
    }),
  );

  server.registerTool(
    'recurrences_list',
    {
      description: 'Recorrências cadastradas (regra, valor estimado, conta/cartão, vigência).',
      inputSchema: {},
      annotations: READ_ANNOTATIONS,
    },
    guard(() =>
      db
        .select()
        .from(recurrences)
        .where(and(eq(recurrences.ownerId, ownerId), isNull(recurrences.deletedAt)))
        .all()
        .map((r) => ({
          id: r.id,
          description: r.description,
          type: r.type,
          rule: readRecurrenceSchedule(r.rule).rule,
          estimatedCents: r.estimatedCents,
          accountId: r.accountId,
          cardId: r.cardId,
          categoryId: r.categoryId,
          splits: JSON.parse(r.splitsJson) as unknown,
          startDate: r.startDate,
          endDate: r.endDate,
          lastGenerated: r.lastGenerated,
        })),
    ),
  );

  server.registerTool(
    'receivables_list',
    {
      description: 'Valores a receber por pessoa, com recebido e saldo restante.',
      inputSchema: {
        personId: Id.optional(),
        status: z.enum(['pending', 'partial', 'received']).optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    guard((a) => {
      const names = new Map(
        db
          .select({ id: people.id, name: people.name })
          .from(people)
          .where(eq(people.ownerId, ownerId))
          .all()
          .map((p) => [p.id, p.name]),
      );
      return db
        .select()
        .from(receivables)
        .where(
          and(
            eq(receivables.ownerId, ownerId),
            isNull(receivables.deletedAt),
            ...(a.personId ? [eq(receivables.personId, a.personId)] : []),
            ...(a.status ? [eq(receivables.status, a.status)] : []),
          ),
        )
        .all()
        .map((r) => ({
          id: r.id,
          personId: r.personId,
          personName: names.get(r.personId) ?? '',
          invoiceId: r.invoiceId,
          amountCents: r.amountCents,
          receivedCents: r.receivedCents,
          remainingCents: r.amountCents - r.receivedCents,
          status: r.status,
        }));
    }),
  );

  server.registerTool(
    'report_monthly',
    {
      description:
        'Relatório do mês agrupado por categoria (padrão), cartão, conta, pessoa ou mês, com totais do titular.',
      inputSchema: {
        month: MonthSchema.optional(),
        groupBy: z.enum(REPORT_GROUP_BY).default('category'),
      },
      annotations: READ_ANNOTATIONS,
    },
    guard((a) => {
      const month = a.month ?? currentMonth();
      return reportSummary(db, ownerId, `${month}-01`, endOf(month), a.groupBy);
    }),
  );

  // ---------- escrita segura (somente escopo read_write) ----------
  // Cliente read nem enxerga estas tools no tools/list; chamar uma delas
  // devolve erro de tool inexistente do protocolo, sem tocar nos dados.
  if (client.scope === 'read_write') {
    server.registerTool(
      'transaction_create',
      {
        description:
          'Cria lançamento de receita, despesa ou estorno em conta ou cartão (com parcelamento e rateio opcionais). Exige idempotency_key: repetir a mesma chamada devolve o lançamento original, sem duplicar.',
        inputSchema: {
          idempotency_key: IdempotencyKey,
          type: z.enum(['income', 'expense', 'refund']),
          description: z.string().trim().min(1).max(200),
          amountCents: PositiveCents,
          date: ISODateSchema,
          accountId: Id.optional().nullable(),
          cardId: Id.optional().nullable(),
          categoryId: Id.optional().nullable(),
          status: z.enum(['paid', 'pending']).default('paid'),
          installments: z.number().int().min(1).max(120).default(1),
          invoiceReferenceMonth: MonthSchema.optional(),
          splits: z.array(SplitShareSchema).max(20).default([]),
          note: z.string().max(1000).optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      guard((a) => {
        const { idempotency_key, ...rest } = a;
        const input = TransactionInput.parse({
          ...rest,
          clientId: deterministicId('tx', `${client.id}:${idempotency_key}`, rest),
          source: 'mcp',
        });
        // Checagem da chave e criação na mesma transação immediate: sem isso,
        // duas chamadas concorrentes (ex.: processos distintos) podem passar
        // pela checagem antes de qualquer uma gravar e duplicar o lançamento.
        return db.transaction(
          () => {
            // mesma chave com payload diferente é conflito, não replay
            const prefix = (input.clientId as string).split('.')[0] as string;
            const clash = db
              .select({ sourceRef: transactions.sourceRef })
              .from(transactions)
              .where(
                and(
                  eq(transactions.ownerId, ownerId),
                  sql`${transactions.sourceRef} GLOB ${prefix + '.*'}`,
                ),
              )
              .get();
            if (clash && clash.sourceRef !== input.clientId) {
              throw new HttpError(409, 'idempotency_key já usada com dados diferentes');
            }
            assertOwned(accounts, input.accountId, 'conta');
            assertOwned(categories, input.categoryId, 'categoria');
            return createTransaction(db, ownerId, input, actor);
          },
          { behavior: 'immediate' },
        );
      }),
    );

    server.registerTool(
      'transaction_update',
      {
        description:
          'Atualiza campos seguros de um lançamento: descrição, categoria, status e observação. Valor, data, conta/cartão e rateio não são alteráveis pelo MCP.',
        // Estrito: campo não permitido (ex.: amountCents) é erro, nunca
        // descartado em silêncio enquanto o resto grava.
        inputSchema: z.strictObject({
          id: Id,
          description: z.string().trim().min(1).max(200).optional(),
          categoryId: Id.nullable().optional(),
          status: z.enum(['paid', 'pending']).optional(),
          note: z.string().max(1000).nullable().optional(),
        }),
        annotations: DESTRUCTIVE_WRITE_ANNOTATIONS,
      },
      guard((a) => {
        const { id, ...fields } = a;
        if (Object.keys(fields).length === 0) {
          throw new HttpError(422, 'informe ao menos um campo para atualizar');
        }
        const before = db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.id, id),
              eq(transactions.ownerId, ownerId),
              isNull(transactions.deletedAt),
            ),
          )
          .get();
        if (!before) throw new HttpError(404, 'lançamento não encontrado');
        // Status de pagamento de fatura, transferência e lançamento de cartão
        // é derivado do fluxo financeiro; alterá-lo dessincroniza saldo x fatura.
        if (
          fields.status !== undefined &&
          (before.type === 'invoice_payment' || before.type === 'transfer' || before.cardId)
        ) {
          throw new HttpError(
            422,
            'status não é alterável em pagamento de fatura, transferência ou lançamento de cartão',
          );
        }
        // Mesma proteção da rota web: fatura não aberta recusa a edição.
        if (before.invoiceId) {
          const summary = invoiceSummary(db, ownerId, before.invoiceId, today());
          if (summary.invoice.status !== 'open' || summary.status !== 'open') {
            throw new HttpError(409, 'invoice_closed');
          }
        }
        assertOwned(categories, fields.categoryId, 'categoria');
        const after = db.transaction((tx) => {
          const row = tx
            .update(transactions)
            .set({ ...fields, updatedAt: nowIso() })
            .where(eq(transactions.id, id))
            .returning()
            .get();
          audit(tx, ownerId, actor, 'transactions', id, 'update', leanTransaction(before), fields);
          return row;
        });
        return leanTransaction(after);
      }),
    );

    server.registerTool(
      'invoice_payment_create',
      {
        description:
          'Registra pagamento de fatura a partir de uma conta. Exige idempotency_key; repetir não paga duas vezes. Pagamento acima do saldo devido é recusado.',
        inputSchema: {
          idempotency_key: IdempotencyKey,
          invoiceId: Id,
          amountCents: PositiveCents,
          accountId: Id,
          date: ISODateSchema.optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      guard((a) =>
        db.transaction(
          (tx) => {
            const s = invoiceSummary(tx, ownerId, a.invoiceId, today());
            const { id, replay } = resolvePaymentId(
              tx,
              transactions,
              ownerId,
              a.invoiceId,
              `mcp:${client.id}:${a.idempotency_key}`,
              { amountCents: a.amountCents, accountId: a.accountId, date: a.date },
            );
            if (replay) {
              return {
                ...leanInvoice(s, cardNames().get(s.invoice.cardId) ?? ''),
                idempotent: true,
              };
            }
            assertOwned(accounts, a.accountId, 'conta');
            if (a.amountCents > s.payableCents) {
              throw new HttpError(422, 'pagamento maior que o saldo devido da fatura');
            }
            const cardName = cardNames().get(s.invoice.cardId) ?? '';
            tx.insert(transactions)
              .values({
                id,
                ownerId,
                type: 'invoice_payment',
                description: `Pagamento fatura ${cardName} ${s.invoice.referenceMonth}`,
                amountCents: a.amountCents,
                date: a.date ?? today(),
                accountId: a.accountId,
                cardId: s.invoice.cardId,
                invoiceId: s.invoice.id,
                status: 'paid',
                source: 'mcp',
              })
              .run();
            recomputeCarry(tx, ownerId, s.invoice.id, today());
            audit(tx, ownerId, actor, 'invoices', s.invoice.id, 'payment', undefined, {
              amountCents: a.amountCents,
            });
            const after = invoiceSummary(tx, ownerId, a.invoiceId, today());
            return { ...leanInvoice(after, cardName), idempotent: false };
          },
          { behavior: 'immediate' },
        ),
      ),
    );

    server.registerTool(
      'receivable_payment_create',
      {
        description:
          'Confirma recebimento (total ou parcial) de um valor a receber. Exige idempotency_key; repetir não credita duas vezes.',
        inputSchema: {
          idempotency_key: IdempotencyKey,
          receivableId: Id,
          amountCents: PositiveCents,
          date: ISODateSchema,
          accountId: Id.optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      guard((a) =>
        db.transaction(
          (tx) => {
            const r = tx
              .select()
              .from(receivables)
              .where(
                and(
                  eq(receivables.id, a.receivableId),
                  eq(receivables.ownerId, ownerId),
                  isNull(receivables.deletedAt),
                ),
              )
              .get();
            if (!r) throw new HttpError(404, 'recebível não encontrado');
            const { id, replay } = resolvePaymentId(
              tx,
              receivablePayments,
              ownerId,
              r.id,
              `mcp:${client.id}:${a.idempotency_key}`,
              { amountCents: a.amountCents, date: a.date, accountId: a.accountId },
            );
            const shape = (row: typeof r, idempotent: boolean) => ({
              id: row.id,
              personId: row.personId,
              invoiceId: row.invoiceId,
              amountCents: row.amountCents,
              receivedCents: row.receivedCents,
              remainingCents: row.amountCents - row.receivedCents,
              status: row.status,
              idempotent,
            });
            if (replay) return shape(r, true);
            assertOwned(accounts, a.accountId, 'conta');
            let next;
            try {
              next = applyReceivablePayment(r, a.amountCents);
            } catch (err) {
              if (err instanceof RangeError) throw new HttpError(422, err.message);
              throw err;
            }
            tx.insert(receivablePayments)
              .values({
                id,
                ownerId,
                receivableId: r.id,
                amountCents: a.amountCents,
                date: a.date,
                accountId: a.accountId ?? null,
              })
              .run();
            const updated = tx
              .update(receivables)
              .set({ ...next, updatedAt: nowIso() })
              .where(eq(receivables.id, r.id))
              .returning()
              .get();
            audit(tx, ownerId, actor, 'receivables', r.id, 'payment', r, next);
            return shape(updated, false);
          },
          { behavior: 'immediate' },
        ),
      ),
    );

    server.registerTool(
      'budget_upsert',
      {
        description:
          'Cria ou atualiza o orçamento de uma categoria num mês (um por categoria/mês; repetir apenas ajusta o limite).',
        inputSchema: {
          categoryId: BudgetInput.shape.categoryId,
          month: BudgetInput.shape.month,
          limitCents: BudgetInput.shape.limitCents,
        },
        annotations: DESTRUCTIVE_WRITE_ANNOTATIONS,
      },
      guard((a) => {
        assertOwned(categories, a.categoryId, 'categoria');
        return db.transaction((tx) => {
          const existing = tx
            .select()
            .from(budgets)
            .where(and(eq(budgets.categoryId, a.categoryId), eq(budgets.month, a.month)))
            .get();
          if (existing && existing.ownerId !== ownerId) {
            throw new HttpError(409, 'orçamento pertence a outro titular');
          }
          const row = existing
            ? tx
                .update(budgets)
                .set({ limitCents: a.limitCents, deletedAt: null, updatedAt: nowIso() })
                .where(eq(budgets.id, existing.id))
                .returning()
                .get()
            : tx
                .insert(budgets)
                .values({ id: newId(), ownerId, ...a })
                .returning()
                .get();
          audit(tx, ownerId, actor, 'budgets', row.id, existing ? 'update' : 'create', existing, a);
          return {
            id: row.id,
            categoryId: row.categoryId,
            month: row.month,
            limitCents: row.limitCents,
          };
        });
      }),
    );

    server.registerTool(
      'goal_create',
      {
        description:
          'Cria uma meta de poupança. Exige idempotency_key; repetir devolve a meta original.',
        inputSchema: {
          idempotency_key: IdempotencyKey,
          name: GoalInput.shape.name,
          targetCents: GoalInput.shape.targetCents,
          currentCents: CentsSchema.min(0).default(0),
          deadline: ISODateSchema.optional().nullable(),
          accountId: Id.optional().nullable(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      guard((a) => {
        const { idempotency_key, ...rest } = a;
        const input = GoalInput.parse({ ...rest, color: null });
        assertOwned(accounts, input.accountId, 'conta');
        const id = deterministicId('goal', `${client.id}:${idempotency_key}`, rest);
        const prefix = id.split('.')[0] as string;
        return db.transaction((tx) => {
          const existing = tx
            .select()
            .from(goals)
            .where(and(eq(goals.ownerId, ownerId), sql`${goals.id} GLOB ${prefix + '.*'}`))
            .get();
          if (existing) {
            if (existing.id !== id) {
              throw new HttpError(409, 'idempotency_key já usada com dados diferentes');
            }
            return { ...leanGoal(existing), idempotent: true };
          }
          const row = tx
            .insert(goals)
            .values({
              id,
              ownerId,
              name: input.name,
              targetCents: input.targetCents,
              currentCents: input.currentCents,
              deadline: input.deadline ?? null,
              accountId: input.accountId ?? null,
            })
            .returning()
            .get();
          audit(tx, ownerId, actor, 'goals', id, 'create', undefined, rest);
          return { ...leanGoal(row), idempotent: false };
        });
      }),
    );

    server.registerTool(
      'goal_contribution_create',
      {
        description:
          'Registra aporte (positivo) ou resgate (negativo) numa meta. Exige idempotency_key; repetir não movimenta duas vezes.',
        inputSchema: {
          idempotency_key: IdempotencyKey,
          goalId: Id,
          amountCents: GoalContributionInput.shape.amountCents,
          date: ISODateSchema.optional(),
          note: z.string().max(500).optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      guard((a) => {
        const { idempotency_key, ...rest } = a;
        const id = deterministicId('contrib', `${client.id}:${idempotency_key}`, rest);
        const prefix = id.split('.')[0] as string;
        return db.transaction(
          (tx) => {
            const goal = tx
              .select()
              .from(goals)
              .where(
                and(eq(goals.id, a.goalId), eq(goals.ownerId, ownerId), isNull(goals.deletedAt)),
              )
              .get();
            if (!goal) throw new HttpError(404, 'meta não encontrada');
            const existing = tx
              .select({ id: goalContributions.id })
              .from(goalContributions)
              .where(
                and(
                  eq(goalContributions.ownerId, ownerId),
                  sql`${goalContributions.id} GLOB ${prefix + '.*'}`,
                ),
              )
              .get();
            if (existing) {
              if (existing.id !== id) {
                throw new HttpError(409, 'idempotency_key já usada com dados diferentes');
              }
              return { ...leanGoal(goal), idempotent: true };
            }
            const next = goal.currentCents + a.amountCents;
            if (next < 0) throw new HttpError(422, 'resgate maior que o valor guardado');
            tx.insert(goalContributions)
              .values({
                id,
                ownerId,
                goalId: goal.id,
                amountCents: a.amountCents,
                date: a.date ?? today(),
                note: a.note ?? null,
              })
              .run();
            const updated = tx
              .update(goals)
              .set({ currentCents: next, updatedAt: nowIso() })
              .where(eq(goals.id, goal.id))
              .returning()
              .get();
            audit(tx, ownerId, actor, 'goals', goal.id, 'contribution', goal, {
              amountCents: a.amountCents,
            });
            return { ...leanGoal(updated), idempotent: false };
          },
          { behavior: 'immediate' },
        );
      }),
    );
  }

  return server;
}

/**
 * Rota /mcp (Streamable HTTP stateless). Sem sessão MCP: cada POST é
 * independente, autenticado pelo Bearer do cliente. GET/DELETE = 405.
 */
export function mcpRoutes(deps: McpDeps): Hono {
  const app = new Hono();
  const ipLimiter = new RateLimiter(120, 60 * 1000, () => deps.now().getTime());
  const clientLimiter = new RateLimiter(300, 60 * 1000, () => deps.now().getTime());

  app.post('/', async (c) => {
    const ip = deps.clientIp(c.req.raw.headers);
    if (!ipLimiter.hit(ip)) return c.json({ error: 'muitas requisições' }, 429);
    const header = c.req.header('authorization') ?? '';
    const m = /^Bearer (\S+)$/.exec(header);
    const client = m ? authenticateMcpToken(deps.db, deps.ownerId, m[1] as string) : null;
    if (!client) return c.json({ error: 'não autenticado' }, 401);

    // Só lê o corpo depois da autenticação (evita parse de até 10 MB sem token).
    // Rate limit por chamada MCP: um lote JSON-RPC conta cada mensagem,
    // não só o POST (senão caberiam até 100 chamadas por requisição).
    let calls = 1;
    try {
      const parsed: unknown = await c.req.raw.clone().json();
      if (Array.isArray(parsed)) {
        calls = Math.max(
          1,
          parsed.filter((msg) => typeof msg === 'object' && msg !== null && 'method' in msg).length,
        );
      }
    } catch {
      calls = 1; // corpo inválido: o transporte responde o erro de protocolo
    }
    for (let i = 1; i < calls; i++) {
      if (!ipLimiter.hit(ip)) return c.json({ error: 'muitas requisições' }, 429);
    }
    for (let i = 0; i < calls; i++) {
      if (!clientLimiter.hit(client.id)) return c.json({ error: 'muitas requisições' }, 429);
    }

    const server = buildMcpServer(deps, client);
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  });

  app.all('/', (c) =>
    c.json({ error: 'método não permitido; use POST (Streamable HTTP stateless)' }, 405, {
      allow: 'POST',
    }),
  );

  return app;
}
