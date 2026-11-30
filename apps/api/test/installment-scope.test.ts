import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { receivables, transactions } from '../src/db/schema.ts';
import { legacyBudgetRows } from '../src/services/data.ts';
import { seed, setup, type Ctx } from './helpers.ts';

type Split = { personId: string; amountCents: number };
type TxOut = {
  id: string;
  amountCents: number;
  invoiceId: string | null;
  installmentNumber: number | null;
  categoryId: string | null;
  source: string;
  splits: Split[];
};
type Created = { data: { transactionIds: string[]; installmentGroupId: string | null } };

async function threeInstallments(ctx: Ctx) {
  const s = await seed(ctx);
  const created = await ctx.call<Created>('POST', '/transactions', {
    type: 'expense',
    description: 'TV',
    amountCents: 30001,
    date: '2026-11-28',
    cardId: s.nubank.id,
    installments: 3,
    splits: [],
  });
  expect(created.status).toBe(201);
  return { ...s, ids: created.body.data.transactionIds };
}

const get = async (ctx: Ctx, id: string) =>
  (await ctx.call<{ data: TxOut }>('GET', `/transactions/${id}`)).body.data;

const wifeCents = (t: TxOut, wifeId: string) =>
  t.splits.find((s) => s.personId === wifeId)?.amountCents ?? 0;

describe('PATCH /transactions/:id com scope em parcelamento', () => {
  it('scope=this altera só a parcela atual (padrão)', async () => {
    const ctx = await setup();
    const { ids, wife } = await threeInstallments(ctx);
    const r = await ctx.call('PATCH', `/transactions/${ids[1]}`, {
      splits: [{ personId: wife.id, percent: 50 }],
    });
    expect(r.status).toBe(200);
    const [a, b, c] = [await get(ctx, ids[0]!), await get(ctx, ids[1]!), await get(ctx, ids[2]!)];
    expect(wifeCents(a, wife.id)).toBe(0);
    expect(wifeCents(b, wife.id)).toBe(5000);
    expect(wifeCents(c, wife.id)).toBe(0);
  });

  it('scope=following aplica da parcela atual em diante, cada uma sobre seu valor', async () => {
    const ctx = await setup();
    const { ids, wife, mercado } = await threeInstallments(ctx);
    const r = await ctx.call('PATCH', `/transactions/${ids[1]}?scope=following`, {
      splits: [{ personId: wife.id, percent: 50 }],
      categoryId: mercado.id,
    });
    expect(r.status).toBe(200);
    const rows = [await get(ctx, ids[0]!), await get(ctx, ids[1]!), await get(ctx, ids[2]!)];
    expect(rows.map((t) => wifeCents(t, wife.id))).toEqual([0, 5000, 5000]);
    expect(rows.map((t) => t.categoryId)).toEqual([null, mercado.id, mercado.id]);
    for (const t of rows) {
      if (t.splits.length === 0) continue;
      expect(t.splits.reduce((acc, s) => acc + s.amountCents, 0)).toBe(t.amountCents);
    }
  });

  it('scope=all aplica a todas as parcelas; soma de cada parcela = seu total', async () => {
    const ctx = await setup();
    const { ids, wife } = await threeInstallments(ctx);
    const r = await ctx.call('PATCH', `/transactions/${ids[2]}?scope=all`, {
      splits: [{ personId: wife.id, percent: 50 }],
    });
    expect(r.status).toBe(200);
    for (const id of ids) {
      const t = await get(ctx, id);
      expect(t.splits.reduce((acc, s) => acc + s.amountCents, 0)).toBe(t.amountCents);
      expect(wifeCents(t, wife.id)).toBeGreaterThan(0);
    }
  });

  it('scope inválido é 422', async () => {
    const ctx = await setup();
    const { ids } = await threeInstallments(ctx);
    expect((await ctx.call('PATCH', `/transactions/${ids[0]}?scope=xyz`, {})).status).toBe(422);
  });
});

describe('PATCH com fatura fechada', () => {
  it('409 invoice_closed sem confirmação; com confirmClosedInvoices aplica e recalcula recebíveis', async () => {
    const ctx = await setup();
    const { ids, wife } = await threeInstallments(ctx);
    const first = await get(ctx, ids[0]!);
    expect((await ctx.call('POST', `/invoices/${first.invoiceId}/close`)).status).toBe(200);

    const blocked = await ctx.call<{ error: string; invoiceIds: string[] }>(
      'PATCH',
      `/transactions/${ids[0]}?scope=all`,
      { splits: [{ personId: wife.id, percent: 50 }] },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body).toEqual({ error: 'invoice_closed', invoiceIds: [first.invoiceId] });
    expect(wifeCents(await get(ctx, ids[0]!), wife.id)).toBe(0);

    const ok = await ctx.call('PATCH', `/transactions/${ids[0]}?scope=all`, {
      splits: [{ personId: wife.id, percent: 50 }],
      confirmClosedInvoices: true,
    });
    expect(ok.status).toBe(200);
    const rec = ctx.db
      .select()
      .from(receivables)
      .where(and(eq(receivables.invoiceId, first.invoiceId!), eq(receivables.personId, wife.id)))
      .get();
    expect(rec?.amountCents).toBe(5000);
  });

  it('remover a divisão zera o recebível da fatura fechada', async () => {
    const ctx = await setup();
    const { ids, wife } = await threeInstallments(ctx);
    await ctx.call('PATCH', `/transactions/${ids[0]}`, {
      splits: [{ personId: wife.id, percent: 50 }],
    });
    const first = await get(ctx, ids[0]!);
    await ctx.call('POST', `/invoices/${first.invoiceId}/close`);
    const ok = await ctx.call('PATCH', `/transactions/${ids[0]}`, {
      splits: [],
      confirmClosedInvoices: true,
    });
    expect(ok.status).toBe(200);
    const rec = ctx.db
      .select()
      .from(receivables)
      .where(and(eq(receivables.invoiceId, first.invoiceId!), eq(receivables.personId, wife.id)))
      .get();
    expect(rec?.amountCents).toBe(0);
  });
});

describe('PATCH de estorno', () => {
  it('estorno gravado com valor negativo não gera 500 ao herdar percentuais', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const created = await ctx.call<Created>('POST', '/transactions', {
      type: 'refund',
      description: 'Estorno',
      amountCents: 10000,
      date: '2026-11-20',
      accountId: s.itau.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    const id = created.body.data.transactionIds[0]!;
    // Dado legado: estorno salvo com valor negativo.
    ctx.db.update(transactions).set({ amountCents: -10000 }).where(eq(transactions.id, id)).run();
    const r = await ctx.call<{ data: TxOut }>('PATCH', `/transactions/${id}`, {
      amountCents: 20000,
    });
    expect(r.status).toBe(200);
    expect(wifeCents(r.body.data, s.wife.id)).toBe(-10000);
  });
});

describe('PATCH de splits por valor em estorno', () => {
  it('aceita amountCents positivos e aplica o sinal pelo tipo', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const created = await ctx.call<Created>('POST', '/transactions', {
      type: 'refund',
      description: 'Estorno',
      amountCents: 10000,
      date: '2026-11-20',
      accountId: s.itau.id,
      splits: [],
    });
    const id = created.body.data.transactionIds[0]!;
    const r = await ctx.call<{ data: TxOut }>('PATCH', `/transactions/${id}`, {
      splits: [{ personId: s.wife.id, amountCents: 3000 }],
    });
    expect(r.status).toBe(200);
    expect(wifeCents(r.body.data, s.wife.id)).toBe(-3000);
    expect(r.body.data.splits.reduce((a, x) => a + x.amountCents, 0)).toBe(-10000);
    expect(r.body.data.splits.every((x) => x.amountCents <= 0)).toBe(true);
  });
});

describe('GET /expenses/monthly shares', () => {
  it('shares reais com sinal no estorno e [] sem divisão', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'refund',
      description: 'Estorno dividido',
      amountCents: 4000,
      date: '2026-11-10',
      accountId: s.itau.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Sem divisão',
      amountCents: 1000,
      date: '2026-11-11',
      accountId: s.itau.id,
      splits: [],
    });
    type M = {
      data: {
        groups: {
          items: { description: string; shares: { personId: string; amountCents: number }[] }[];
        }[];
      };
    };
    const r = await ctx.call<M>('GET', '/expenses/monthly?month=2026-11');
    const items = r.body.data.groups.flatMap((g) => g.items);
    const refund = items.find((i) => i.description === 'Estorno dividido');
    expect(refund?.shares.find((x) => x.personId === s.wife.id)?.amountCents).toBe(-2000);
    expect(refund?.shares.every((x) => x.personId !== '')).toBe(true);
    expect(refund?.shares.reduce((a, x) => a + x.amountCents, 0)).toBe(-4000);
    const plain = items.find((i) => i.description === 'Sem divisão');
    expect(plain?.shares.filter((x) => x.personId === '')).toEqual([]);
  });
});

describe('origem dos lançamentos', () => {
  it('criação pela API web grava source=app mesmo se o cliente mandar outra', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const created = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Café',
      amountCents: 500,
      date: '2026-11-20',
      accountId: s.itau.id,
      source: 'telegram',
      splits: [],
    });
    expect((await get(ctx, created.body.data.transactionIds[0]!)).source).toBe('app');
  });

  it('importação CSV grava source=csv', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call('POST', '/import/statement', {
      accountId: s.itau.id,
      format: 'csv',
      content: 'data;descricao;valor\n05/11/2026;PADARIA;-12,50\n',
      dryRun: false,
    });
    expect(r.status).toBe(200);
    const rows = ctx.db
      .select()
      .from(transactions)
      .where(and(eq(transactions.accountId, s.itau.id), isNull(transactions.deletedAt)))
      .all();
    expect(rows.map((t) => t.source)).toEqual(['csv']);
  });
});

describe('importador legado: orçamento sem categoria', () => {
  it('pula com warning em vez de gravar categoria nula', () => {
    const warnings: string[] = [];
    const rows = legacyBudgetRows(
      [
        { legacyCategoryId: 'ok', month: '2026-11', limitCents: 100 },
        { legacyCategoryId: 'missing', month: '2026-11', limitCents: 200 },
      ],
      (id: string | null) => (id === 'ok' ? 'cat-1' : null),
      warnings,
    );
    expect(rows).toEqual([{ categoryId: 'cat-1', month: '2026-11', limitCents: 100 }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('missing');
  });
});
