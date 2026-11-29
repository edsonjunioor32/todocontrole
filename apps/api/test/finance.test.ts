import { describe, expect, it } from 'vitest';
import { runDaily } from '../src/cron.ts';
import { createLogger } from '../src/lib/logger.ts';
import { seed, setup } from './helpers.ts';

type Tx = {
  id: string;
  invoiceId: string | null;
  amountCents: number;
  splits: { personId: string; amountCents: number }[];
};
type Created = {
  data: { transactionIds: string[]; installmentGroupId: string | null; idempotent: boolean };
};
type Inv = {
  invoice: {
    id: string;
    referenceMonth: string;
    closingDate: string;
    dueDate: string;
    carriedBalanceCents: number;
  };
  status: string;
  totalCents: number;
  ownerCents: number;
  payableCents: number;
  byPerson: { personId: string; amountCents: number }[];
};

describe('cadastros', () => {
  it('CRUD de contas com validação e exclusão lógica', async () => {
    const ctx = await setup();
    expect((await ctx.call('POST', '/accounts', { name: '', type: 'checking' })).status).toBe(422);
    const created = await ctx.call<{ data: { id: string; name: string } }>('POST', '/accounts', {
      name: 'Nubank conta',
      type: 'checking',
      openingBalanceCents: 10000,
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const patched = await ctx.call<{ data: { name: string; openingBalanceCents: number } }>(
      'PATCH',
      `/accounts/${id}`,
      {
        name: 'NuConta',
      },
    );
    expect(patched.body.data).toMatchObject({ name: 'NuConta', openingBalanceCents: 10000 });
    expect((await ctx.call('PATCH', `/accounts/${id}`, { type: 'xyz' })).status).toBe(422);
    expect((await ctx.call('DELETE', `/accounts/${id}`)).status).toBe(204);
    expect((await ctx.call('GET', `/accounts/${id}`)).status).toBe(404);
    expect((await ctx.call('DELETE', `/accounts/${id}`)).status).toBe(404);
    expect((await ctx.call('PATCH', `/accounts/${id}`, { name: 'x' })).status).toBe(404);
  });

  it('titular existe e não pode ser removido; apelido duplicado é 409', async () => {
    const ctx = await setup();
    const list = await ctx.call<{ data: { id: string; isSelf: boolean }[] }>('GET', '/people');
    const self = list.body.data.find((p) => p.isSelf);
    expect(self).toBeDefined();
    expect((await ctx.call('DELETE', `/people/${self?.id}`)).status).toBe(409);
    const s = await seed(ctx);
    const dup = await ctx.call('POST', '/aliases', {
      entityType: 'card',
      entityId: s.xp.id,
      alias: 'NUBANK',
    });
    expect(dup.status).toBe(409);
  });

  it('cartão com dia inválido é rejeitado', async () => {
    const ctx = await setup();
    expect(
      (await ctx.call('POST', '/cards', { name: 'X', closingDay: 32, dueDay: 1 })).status,
    ).toBe(422);
  });
});

describe('lançamentos', () => {
  it('mercado 230 no Nubank metade esposa → splits 115/115 na fatura certa', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado',
      amountCents: 23000,
      date: '2026-11-28',
      cardId: s.nubank.id,
      categoryId: s.mercado.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    expect(r.status).toBe(201);
    const tx = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${r.body.data.transactionIds[0]}`)
    ).body.data;
    expect(tx.splits.map((x) => x.amountCents).sort()).toEqual([11500, 11500]);
    const inv = (await ctx.call<{ data: Inv }>('GET', `/invoices/${tx.invoiceId}`)).body.data;
    expect(inv.invoice).toMatchObject({
      referenceMonth: '2026-12',
      closingDate: '2026-12-03',
      dueDate: '2026-12-10',
    });
    expect(inv.totalCents).toBe(23000);
    expect(inv.ownerCents).toBe(11500);
  });

  it('R$ 1.200 em 12x → 12 parcelas de R$ 100 em 12 faturas', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'TV',
      amountCents: 120000,
      date: '2026-11-28',
      cardId: s.nubank.id,
      installments: 12,
    });
    expect(r.body.data.transactionIds).toHaveLength(12);
    const invs = (await ctx.call<{ data: Inv[] }>('GET', `/invoices?cardId=${s.nubank.id}`)).body
      .data;
    expect(invs).toHaveLength(12);
    expect(invs.every((i) => i.totalCents === 10000)).toBe(true);
  });

  it('compra depois do fechamento cai na fatura seguinte', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const mk = (date: string) =>
      ctx.call<Created>('POST', '/transactions', {
        type: 'expense',
        description: 'X',
        amountCents: 100,
        date,
        cardId: s.nubank.id,
      });
    const a = await mk('2026-12-03');
    const b = await mk('2026-12-04');
    const ta = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${a.body.data.transactionIds[0]}`)
    ).body.data;
    const tb = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${b.body.data.transactionIds[0]}`)
    ).body.data;
    expect(ta.invoiceId).not.toBe(tb.invoiceId);
  });

  it('idempotência por clientId', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const body = {
      clientId: 'offline-1',
      type: 'expense',
      description: 'Pão',
      amountCents: 900,
      date: '2026-11-28',
      accountId: s.itau.id,
    };
    const a = await ctx.call<Created>('POST', '/transactions', body);
    const b = await ctx.call<Created>('POST', '/transactions', body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.idempotent).toBe(true);
    expect(b.body.data.transactionIds).toEqual(a.body.data.transactionIds);
  });

  it('validações: conta e cartão juntos, pessoa inexistente, parcela sem cartão', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const base = { type: 'expense', description: 'X', amountCents: 100, date: '2026-11-28' };
    expect(
      (
        await ctx.call('POST', '/transactions', {
          ...base,
          accountId: s.itau.id,
          cardId: s.nubank.id,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await ctx.call('POST', '/transactions', {
          ...base,
          accountId: s.itau.id,
          splits: [{ personId: 'nope', percent: 50 }],
        })
      ).status,
    ).toBe(422);
    expect(
      (await ctx.call('POST', '/transactions', { ...base, accountId: s.itau.id, installments: 2 }))
        .status,
    ).toBe(422);
    expect((await ctx.call('POST', '/transactions', { ...base, accountId: 'nope' })).status).toBe(
      404,
    );
  });

  it('exclusão de grupo: esta, esta e as próximas, todas', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Tênis',
      amountCents: 60000,
      date: '2026-11-28',
      cardId: s.xp.id,
      installments: 3,
    });
    const [first, second] = r.body.data.transactionIds;
    expect(
      (
        await ctx.call<{ data: { deleted: number } }>(
          'DELETE',
          `/transactions/${second}?scope=following`,
        )
      ).body.data.deleted,
    ).toBe(2);
    expect(
      (await ctx.call<{ data: { deleted: number } }>('DELETE', `/transactions/${first}?scope=all`))
        .body.data.deleted,
    ).toBe(1);
    expect((await ctx.call('DELETE', `/transactions/${first}?scope=bad`)).status).toBe(404);
  });

  it('edição recalcula splits e move entre faturas do mesmo cartão', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Jantar',
      amountCents: 10000,
      date: '2026-11-28',
      cardId: s.nubank.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    const id = r.body.data.transactionIds[0];
    const edited = await ctx.call<{ data: Tx }>('PATCH', `/transactions/${id}`, {
      amountCents: 10001,
    });
    expect(edited.body.data.splits.reduce((a, x) => a + x.amountCents, 0)).toBe(10001);
    const other = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Y',
      amountCents: 1,
      date: '2027-01-20',
      cardId: s.nubank.id,
    });
    const otherTx = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${other.body.data.transactionIds[0]}`)
    ).body.data;
    const moved = await ctx.call<{ data: Tx }>('PATCH', `/transactions/${id}`, {
      invoiceId: otherTx.invoiceId,
    });
    expect(moved.body.data.invoiceId).toBe(otherTx.invoiceId);
    const xpTx = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Z',
      amountCents: 1,
      date: '2026-11-28',
      cardId: s.xp.id,
    });
    const xpInv = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${xpTx.body.data.transactionIds[0]}`)
    ).body.data.invoiceId;
    expect((await ctx.call('PATCH', `/transactions/${id}`, { invoiceId: xpInv })).status).toBe(422);
    const list = await ctx.call<{ data: Tx[] }>('GET', '/transactions?month=2026-11');
    expect(list.body.data.length).toBeGreaterThan(0);
    expect((await ctx.call('GET', '/transactions?month=11-2026')).status).toBe(422);
  });
});

describe('faturas e recebíveis', () => {
  it('fechamento gera recebíveis, cobrança e pagamento parcial leva saldo à próxima', async () => {
    const ctx = await setup({ now: new Date('2026-11-20T15:00:00Z') });
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado',
      amountCents: 23000,
      date: '2026-11-20',
      cardId: s.nubank.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'Farmácia',
      amountCents: 5000,
      date: '2026-11-21',
      cardId: s.nubank.id,
      splits: [{ personId: s.mom.id, percent: 100 }],
    });
    const tx = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${r.body.data.transactionIds[0]}`)
    ).body.data;
    const invId = tx.invoiceId as string;

    ctx.setNow(new Date('2026-12-04T15:00:00Z'));
    const closed = runDaily(
      ctx.db,
      ctx.env.OWNER_ID,
      new Date('2026-12-04T15:00:00Z'),
      createLogger({}, true),
    );
    expect(closed.closed).toBe(1);

    const recs = (
      await ctx.call<{ data: { id: string; personId: string; amountCents: number }[] }>(
        'GET',
        '/receivables',
      )
    ).body.data;
    expect(recs.map((x) => [x.personId, x.amountCents]).sort()).toEqual(
      [
        [s.wife.id, 11500],
        [s.mom.id, 5000],
      ].sort(),
    );
    const billing = await ctx.call<{ data: { text: string } }>(
      'GET',
      `/invoices/${invId}/billing/${s.mom.id}`,
    );
    expect(billing.body.data.text).toContain('Total: R$ 50,00');

    const paid = await ctx.call<{ data: Inv }>('POST', `/invoices/${invId}/payments`, {
      amountCents: 20000,
      accountId: s.itau.id,
    });
    expect(paid.status).toBe(201);
    expect(paid.body.data).toMatchObject({ payableCents: 8000, status: 'partial' });
    const invs = (await ctx.call<{ data: Inv[] }>('GET', `/invoices?cardId=${s.nubank.id}`)).body
      .data;
    const next = invs.find((i) => i.invoice.referenceMonth === '2027-01');
    expect(next?.invoice.carriedBalanceCents).toBe(8000);
    expect(next?.totalCents).toBe(8000);

    const mom = recs.find((x) => x.personId === s.mom.id) as { id: string };
    const p1 = await ctx.call<{ data: { status: string } }>(
      'POST',
      `/receivables/${mom.id}/payments`,
      { amountCents: 2000, date: '2026-12-05' },
    );
    expect(p1.body.data.status).toBe('partial');
    expect(
      (
        await ctx.call('POST', `/receivables/${mom.id}/payments`, {
          amountCents: 9000,
          date: '2026-12-05',
        })
      ).status,
    ).toBe(422);
    const p2 = await ctx.call<{ data: { status: string } }>(
      'POST',
      `/receivables/${mom.id}/payments`,
      { amountCents: 3000, date: '2026-12-06' },
    );
    expect(p2.body.data.status).toBe('received');
  });

  it('estorno maior que a fatura gera crédito na próxima', async () => {
    const ctx = await setup({ now: new Date('2026-11-20T15:00:00Z') });
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'A',
      amountCents: 1000,
      date: '2026-11-20',
      cardId: s.nubank.id,
    });
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'refund',
      description: 'Estorno',
      amountCents: 5000,
      date: '2026-11-21',
      cardId: s.nubank.id,
    });
    const invId = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${r.body.data.transactionIds[0]}`)
    ).body.data.invoiceId;
    ctx.setNow(new Date('2026-12-04T15:00:00Z'));
    await ctx.call('POST', `/invoices/${invId}/close`);
    const inv = (await ctx.call<{ data: Inv }>('GET', `/invoices/${invId}`)).body.data;
    expect(inv).toMatchObject({ totalCents: -4000, payableCents: 0, status: 'paid' });
    const invs = (await ctx.call<{ data: Inv[] }>('GET', `/invoices?cardId=${s.nubank.id}`)).body
      .data;
    expect(
      invs.find((i) => i.invoice.referenceMonth === '2027-01')?.invoice.carriedBalanceCents,
    ).toBe(-4000);
  });

  it('ajuste manual de datas da fatura', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const r = await ctx.call<Created>('POST', '/transactions', {
      type: 'expense',
      description: 'A',
      amountCents: 1000,
      date: '2026-11-28',
      cardId: s.nubank.id,
    });
    const invId = (
      await ctx.call<{ data: Tx }>('GET', `/transactions/${r.body.data.transactionIds[0]}`)
    ).body.data.invoiceId;
    const adj = await ctx.call<{ data: Inv & { invoice: { manualOverride: boolean } } }>(
      'PATCH',
      `/invoices/${invId}`,
      { dueDate: '2026-12-12' },
    );
    expect(adj.body.data.invoice).toMatchObject({ dueDate: '2026-12-12', manualOverride: true });
    expect((await ctx.call('PATCH', `/invoices/${invId}`, { dueDate: '2026-11-01' })).status).toBe(
      422,
    );
    expect((await ctx.call('PATCH', `/invoices/${invId}`, {})).status).toBe(422);
    expect((await ctx.call('GET', '/invoices/nope')).status).toBe(404);
    expect(
      (await ctx.call('POST', `/invoices/${invId}/payments`, { amountCents: 1, accountId: 'nope' }))
        .status,
    ).toBe(404);
  });
});
