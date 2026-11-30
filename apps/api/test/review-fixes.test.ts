import { describe, expect, it } from 'vitest';
import { seed, setup, type Ctx } from './helpers.ts';

type Tx = {
  id: string;
  description: string;
  type: string;
  status: string;
  invoiceId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  date: string;
};
type InvoiceRow = { invoice: { id: string; referenceMonth: string } };

const fatura = (o: {
  due: string;
  closing: string;
  body: string;
  total: string;
  previous?: string;
}) =>
  [
    'Ourocard Visa',
    `Vencimento ${o.due}`,
    `Saldo fatura anterior R$ ${o.previous ?? '0,00'}`,
    `Fatura fechada em ${o.closing}`,
    'Lançamentos nesta fatura',
    o.body,
    `Total da Fatura R$ ${o.total}`,
  ].join('\n');

async function importInvoice(
  ctx: Ctx,
  cardId: string,
  content: string,
  extra: Record<string, unknown> = {},
) {
  return ctx.call<{ data: Record<string, unknown> }>('POST', '/import/statement', {
    content,
    cardId,
    dryRun: false,
    ...extra,
  });
}

async function cardTxs(ctx: Ctx, cardId: string) {
  const r = await ctx.call<{ data: Tx[] }>('GET', `/transactions?cardId=${cardId}&limit=500`);
  return r.body.data;
}

async function invoiceMonths(ctx: Ctx, cardId: string) {
  const r = await ctx.call<{ data: InvoiceRow[] }>('GET', `/invoices?cardId=${cardId}`);
  return new Map(r.body.data.map((i) => [i.invoice.id, i.invoice.referenceMonth]));
}

describe('importação Ourocard: revisão', () => {
  it('parcela 4/10 em dezembro não move a 3/10 de novembro', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const nov = await importInvoice(
      ctx,
      s.nubank.id,
      fatura({
        due: '15/11/2026',
        closing: '05/11/2026',
        body: '20/09 LOJA X PARC 3/10 BR R$ 100,00',
        total: '100,00',
      }),
    );
    expect(nov.status).toBe(200);
    const dez = await importInvoice(
      ctx,
      s.nubank.id,
      fatura({
        due: '15/12/2026',
        closing: '05/12/2026',
        body: '20/09 LOJA X PARC 4/10 BR R$ 100,00',
        total: '100,00',
      }),
    );
    expect(dez.status).toBe(200);
    expect(dez.body.data).toMatchObject({ created: 1, corrected: 0 });
    const months = await invoiceMonths(ctx, s.nubank.id);
    const txs = (await cardTxs(ctx, s.nubank.id)).filter((t) => t.description.includes('LOJA X'));
    expect(txs).toHaveLength(2);
    const byParcel = new Map(txs.map((t) => [t.installmentNumber, months.get(t.invoiceId ?? '')]));
    expect(byParcel.get(3)).toBe('2026-11');
    expect(byParcel.get(4)).toBe('2026-12');
  });

  it('sem format explícito usa o formato detectado (ourocard)', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const dry = await ctx.call<{
      data: {
        rows: { type: string }[];
        totalMatches: boolean | null;
        totalVerifiable: boolean;
      };
    }>('POST', '/import/statement', {
      content: fatura({
        due: '15/11/2026',
        closing: '05/11/2026',
        body: '01/11 COMPRA BR R$ 100,00\n02/11 CREDITO BR R$ -10,00',
        total: '90,00',
      }),
      cardId: s.nubank.id,
    });
    expect(dry.status).toBe(200);
    expect(dry.body.data.rows.map((r) => r.type)).toEqual(['expense', 'refund']);
    expect(dry.body.data.totalVerifiable).toBe(true);
    expect(dry.body.data.totalMatches).toBe(true);
  });

  it('Ourocard detectado com destino conta é recusado', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call('POST', '/import/statement', {
      content: fatura({
        due: '15/11/2026',
        closing: '05/11/2026',
        body: '01/11 X BR R$ 1,00',
        total: '1,00',
      }),
      accountId: s.itau.id,
    });
    expect(r.status).toBe(422);
  });

  it('total divergente: 422 sem acceptTotalMismatch, aceita com a flag', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const content = fatura({
      due: '15/11/2026',
      closing: '05/11/2026',
      body: '01/11 COMPRA BR R$ 100,00',
      total: '150,00',
    });
    const dry = await ctx.call<{ data: { totalMatches: boolean } }>('POST', '/import/statement', {
      content,
      cardId: s.nubank.id,
    });
    expect(dry.status).toBe(200);
    expect(dry.body.data.totalMatches).toBe(false);
    const blocked = await importInvoice(ctx, s.nubank.id, content);
    expect(blocked.status).toBe(422);
    expect(await cardTxs(ctx, s.nubank.id)).toHaveLength(0);
    const ok = await importInvoice(ctx, s.nubank.id, content, { acceptTotalMismatch: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data.created).toBe(1);
  });

  it('total não verificável (sem saldo anterior) não bloqueia', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const content = [
      'Ourocard',
      'Vencimento 15/11/2026',
      'Fatura fechada em 05/11/2026',
      'Lançamentos nesta fatura',
      '01/11 COMPRA BR R$ 100,00',
      'Total da Fatura R$ 150,00',
    ].join('\n');
    const r = await importInvoice(ctx, s.nubank.id, content);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ totalVerifiable: false, totalMatches: null });
  });

  it('correção de fatura deriva o status da fatura de destino (paga → paid)', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const body = '01/11 LOJA Z BR R$ 50,00';
    const wrong = await importInvoice(
      ctx,
      s.xp.id,
      fatura({ due: '05/01/2027', closing: '25/12/2026', body, total: '50,00' }),
    );
    expect(wrong.status).toBe(200);
    // fatura de dezembro já existe e está paga
    const dec = await ctx.call<{ data: { id: string } }>('POST', '/transactions', {
      type: 'expense',
      description: 'Outra',
      amountCents: 1000,
      date: '2026-11-10',
      cardId: s.xp.id,
      invoiceReferenceMonth: '2026-12',
    });
    expect(dec.status).toBe(201);
    const months = await invoiceMonths(ctx, s.xp.id);
    const decId = [...months.entries()].find(([, m]) => m === '2026-12')?.[0] as string;
    const pay = await ctx.call('POST', `/invoices/${decId}/payments`, {
      amountCents: 1000,
      accountId: s.itau.id,
      date: '2026-12-01',
    });
    expect(pay.status).toBeLessThan(300);
    const fixed = await importInvoice(
      ctx,
      s.xp.id,
      fatura({ due: '05/12/2026', closing: '25/11/2026', body, total: '60,00' }),
      { acceptTotalMismatch: true },
    );
    expect(fixed.body.data).toMatchObject({ corrected: 1, created: 0 });
    const tx = (await cardTxs(ctx, s.xp.id)).find((t) => t.description === 'LOJA Z') as Tx;
    expect(months.get(tx.invoiceId ?? '')).toBe('2026-12');
    expect(tx.status).toBe('paid');
  });
});

describe('GET /expenses/monthly', () => {
  it('parcelas, estornos e divisão 50/50 num único endpoint', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Escola',
      amountCents: 20000,
      date: '2026-12-10',
      accountId: s.itau.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    const imp = await importInvoice(
      ctx,
      s.nubank.id,
      fatura({
        due: '10/12/2026',
        closing: '03/12/2026',
        body: '20/10 LOJA PARC 2/5 BR R$ 100,00\n25/11 ESTORNO BR R$ -30,00',
        total: '70,00',
      }),
    );
    expect(imp.status).toBe(200);
    type M = {
      data: {
        totalCents: number;
        selfCents: number;
        groups: { key: string; source: string; items: { id: string }[] }[];
      };
    };
    const all = await ctx.call<M>('GET', '/expenses/monthly?month=2026-12');
    expect(all.status).toBe(200);
    expect(all.body.data.totalCents).toBe(20000 + 10000 - 3000);
    expect(all.body.data.selfCents).toBe(10000 + 10000 - 3000);
    const card = await ctx.call<M>('GET', `/expenses/monthly?month=2026-12&cardId=${s.nubank.id}`);
    expect(card.body.data.groups.every((g) => g.source === 'card')).toBe(true);
    expect(card.body.data.totalCents).toBe(7000);

    const empty = await ctx.call<M>('GET', '/expenses/monthly?month=2027-05');
    expect(empty.body.data).toMatchObject({ totalCents: 0, selfCents: 0, groups: [] });
    expect((await ctx.call('GET', '/expenses/monthly?month=2026-13')).status).toBe(422);
  });

  it('50/50 puro: bruto 200, minha parte 100', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Plano',
      amountCents: 20000,
      date: '2026-12-02',
      accountId: s.itau.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    const r = await ctx.call<{ data: { totalCents: number; selfCents: number } }>(
      'GET',
      '/expenses/monthly?month=2026-12',
    );
    expect(r.body.data).toMatchObject({ totalCents: 20000, selfCents: 10000 });
  });
});

describe('/saldo do bot', () => {
  it('usa o mesmo saldo do summary (estorno em conta soma)', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<{ data: { code: string } }>('POST', '/telegram/pairing-code');
    let u = 9000;
    const msg = (text: string) => ({
      update_id: ++u,
      message: { message_id: u, chat: { id: 777 }, text },
    });
    await ctx.webhook(msg(`/start ${r.body.data.code}`));
    await ctx.call('POST', '/transactions', {
      type: 'refund',
      description: 'Estorno',
      amountCents: 5000,
      date: '2026-11-20',
      accountId: s.itau.id,
    });
    await ctx.webhook(msg('/saldo'));
    expect(ctx.telegram.last()?.text).toContain('Itaú: R$ 50,00');
  });
});
