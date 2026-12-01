import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { transactionSplits } from '../src/db/schema.ts';
import { seed, setup, type Ctx } from './helpers.ts';

async function scenario(ctx: Ctx) {
  const s = await seed(ctx);
  await ctx.call('POST', '/accounts', {
    name: 'Reserva',
    type: 'savings',
    openingBalanceCents: 1000,
  });
  await ctx.call('POST', '/transactions', {
    type: 'income',
    description: 'Salário',
    amountCents: 500000,
    date: '2026-11-05',
    accountId: s.itau.id,
  });
  await ctx.call('POST', '/transactions', {
    type: 'expense',
    description: 'Mercado',
    amountCents: 20000,
    date: '2026-11-10',
    cardId: s.nubank.id,
    categoryId: s.mercado.id,
    splits: [{ personId: s.wife.id, percent: 50 }],
  });
  await ctx.call('POST', '/transactions', {
    type: 'expense',
    description: 'Farmácia mãe',
    amountCents: 3000,
    date: '2026-11-12',
    cardId: s.nubank.id,
    splits: [{ personId: s.mom.id, percent: 100 }],
  });
  await ctx.call('POST', '/transactions', {
    type: 'expense',
    description: 'Padaria',
    amountCents: 1000,
    date: '2026-11-15',
    accountId: s.itau.id,
    categoryId: s.mercado.id,
  });
  await ctx.call('POST', '/transactions', {
    type: 'expense',
    description: 'Conta futura',
    amountCents: 7000,
    date: '2026-11-30',
    accountId: s.itau.id,
    status: 'pending',
  });
  return s;
}

describe('relatórios', () => {
  it('summary por categoria e pessoa, drill-down e validação', async () => {
    const ctx = await setup();
    const s = await scenario(ctx);
    type Rep = {
      data: {
        totals: {
          expenseCents: number;
          incomeCents: number;
          selfExpenseCents: number;
          thirdPartyExpenseCents: number;
        };
        groups: { key: string; label: string; netExpenseCents: number; selfExpenseCents: number }[];
      };
    };
    const r = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-11-01&to=2026-11-30&groupBy=category',
    );
    expect(r.status).toBe(200);
    expect(r.body.data.totals).toMatchObject({
      expenseCents: 8000,
      incomeCents: 500000,
    });
    const december = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-12-01&to=2026-12-31&groupBy=category',
    );
    const monthly = await ctx.call<{ data: { totalCents: number; selfCents: number } }>(
      'GET',
      '/expenses/monthly?month=2026-12',
    );
    expect(monthly.status).toBe(200);
    expect(december.body.data.totals).toMatchObject({
      expenseCents: 23000,
      incomeCents: 0,
      selfExpenseCents: 10000,
      thirdPartyExpenseCents: 13000,
      netExpenseCents: monthly.body.data.totalCents,
    });
    expect(monthly.body.data.selfCents).toBe(december.body.data.totals.selfExpenseCents);
    expect(r.body.data.groups.find((g) => g.key === s.mercado.id)).toMatchObject({
      label: 'Mercado',
      netExpenseCents: 1000,
      selfExpenseCents: 1000,
    });
    expect(december.body.data.groups.find((g) => g.key === s.mercado.id)).toMatchObject({
      label: 'Mercado',
      netExpenseCents: 20000,
      selfExpenseCents: 10000,
    });
    expect(r.body.data.groups.find((g) => g.key === 'none')?.label).toBe('Sem categoria');

    const byPerson = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-12-01&to=2026-12-31&groupBy=person',
    );
    expect(byPerson.body.data.groups.find((g) => g.key === s.mom.id)).toMatchObject({
      label: 'Maria',
      netExpenseCents: 3000,
    });
    const byCard = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-12-01&to=2026-12-31&groupBy=card',
    );
    expect(byCard.body.data.groups.find((g) => g.key === s.nubank.id)?.label).toBe('Nubank');
    const byMonth = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-12-01&to=2026-12-31&groupBy=month',
    );
    expect(byMonth.body.data.groups[0]?.label).toBe('2026-12');
    const byAcc = await ctx.call<Rep>(
      'GET',
      '/reports/summary?from=2026-11-01&to=2026-11-30&groupBy=account',
    );
    expect(byAcc.body.data.groups.find((g) => g.key === s.itau.id)?.label).toBe('Itaú');

    const dd = await ctx.call<{ data: { description: string; splits: unknown[] }[] }>(
      'GET',
      `/reports/drilldown?from=2026-12-01&to=2026-12-31&groupBy=person&key=${s.wife.id}`,
    );
    expect(dd.body.data.map((t) => t.description)).toEqual(['Mercado']);
    const ddCat = await ctx.call<{ data: unknown[] }>(
      'GET',
      `/reports/drilldown?from=2026-11-01&to=2026-11-30&groupBy=category&key=${s.mercado.id}`,
    );
    expect(ddCat.body.data).toHaveLength(1);

    expect(
      (await ctx.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30&groupBy=x')).status,
    ).toBe(422);
    expect((await ctx.call('GET', '/reports/summary?from=2026-12-01&to=2026-11-30')).status).toBe(
      422,
    );
    expect(
      (await ctx.call('GET', '/reports/drilldown?from=2026-11-01&to=2026-11-30&groupBy=card'))
        .status,
    ).toBe(422);
  });
});

describe('mês de despesas de uma fatura com vencimento ajustado', () => {
  it('conta a compra e o estorno somente no mês do vencimento, inclusive no detalhamento', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const purchaseDate = '2026-10-10';
    const dueDate = '2026-12-10';
    const purchase = {
      date: purchaseDate,
      cardId: s.nubank.id,
      categoryId: s.mercado.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    };
    expect(
      (
        await ctx.call('POST', '/transactions', {
          ...purchase,
          type: 'expense',
          description: 'Compra de outubro',
          amountCents: 12000,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await ctx.call('POST', '/transactions', {
          ...purchase,
          type: 'refund',
          description: 'Estorno de outubro',
          amountCents: 2000,
        })
      ).status,
    ).toBe(201);
    const invoice = await ctx.call<{ data: { invoice: { id: string; referenceMonth: string } }[] }>(
      'GET',
      `/invoices?cardId=${s.nubank.id}`,
    );
    const original = invoice.body.data[0]!.invoice;
    expect(original.referenceMonth).toBe('2026-11');
    const adjusted = await ctx.call<{
      data: { invoice: { referenceMonth: string; dueDate: string } };
    }>('PATCH', `/invoices/${original.id}`, { dueDate });
    expect(adjusted.status).toBe(200);
    expect(adjusted.body.data.invoice).toMatchObject({ referenceMonth: '2026-11', dueDate });

    const totals = [];
    for (const month of ['2026-10', '2026-11', '2026-12']) {
      const range = `from=${month}-01&to=${month === '2026-11' ? `${month}-30` : `${month}-31`}&groupBy=month`;
      const [monthly, dashboard, report, details] = await Promise.all([
        ctx.call<{ data: { totalCents: number; selfCents: number } }>(
          'GET',
          `/expenses/monthly?month=${month}`,
        ),
        ctx.call<{ data: { selfSpendCents: number } }>('GET', `/summary?month=${month}`),
        ctx.call<{
          data: { groups: { key: string; netExpenseCents: number; selfExpenseCents: number }[] };
        }>('GET', `/reports/summary?${range}`),
        ctx.call<{ data: { date: string; description: string }[] }>(
          'GET',
          `/reports/drilldown?${range}&key=${month}`,
        ),
      ]);
      const group = report.body.data.groups.find((g) => g.key === month);
      totals.push({
        month,
        expenses: monthly.body.data.totalCents,
        selfExpenses: monthly.body.data.selfCents,
        dashboard: dashboard.body.data.selfSpendCents,
        report: group?.netExpenseCents ?? 0,
        selfReport: group?.selfExpenseCents ?? 0,
        details: details.body.data.map(({ date, description }) => [date, description]).sort(),
      });
    }
    expect(totals).toEqual([
      {
        month: '2026-10',
        expenses: 0,
        selfExpenses: 0,
        dashboard: 0,
        report: 0,
        selfReport: 0,
        details: [],
      },
      {
        month: '2026-11',
        expenses: 0,
        selfExpenses: 0,
        dashboard: 0,
        report: 0,
        selfReport: 0,
        details: [],
      },
      {
        month: '2026-12',
        expenses: 10000,
        selfExpenses: 5000,
        dashboard: 5000,
        report: 10000,
        selfReport: 5000,
        details: [
          [purchaseDate, 'Compra de outubro'],
          [purchaseDate, 'Estorno de outubro'],
        ],
      },
    ]);
  });
});

it('atribui ao titular a despesa antiga sem rateio nos totais e no detalhamento', async () => {
  const ctx = await setup();
  const s = await seed(ctx);
  const tx = await ctx.call<{ data: { transactionIds: string[] } }>('POST', '/transactions', {
    type: 'expense',
    description: 'Despesa antiga',
    amountCents: 2500,
    accountId: s.itau.id,
    date: '2026-11-20',
  });
  const id = tx.body.data.transactionIds[0]!;
  ctx.db.delete(transactionSplits).where(eq(transactionSplits.transactionId, id)).run();
  const report = await ctx.call<{
    data: { totals: { selfExpenseCents: number }; groups: { key: string }[] };
  }>('GET', '/reports/summary?from=2026-11-01&to=2026-11-30&groupBy=person');
  const dashboard = await ctx.call<{ data: { selfSpendCents: number } }>(
    'GET',
    '/summary?month=2026-11',
  );
  const detail = await ctx.call<{ data: { id: string }[] }>(
    'GET',
    `/reports/drilldown?from=2026-11-01&to=2026-11-30&groupBy=person&key=${report.body.data.groups[0]?.key}`,
  );
  expect([report.body.data.totals.selfExpenseCents, dashboard.body.data.selfSpendCents]).toEqual([
    2500, 2500,
  ]);
  expect(report.body.data.groups[0]?.key).not.toBe('none');
  expect(detail.body.data.map((row) => row.id)).toEqual([id]);
});

describe('resumo do dashboard', () => {
  it('saldos, gasto do titular, faturas, devido por pessoa e projeção', async () => {
    const ctx = await setup();
    const s = await scenario(ctx);
    type Sum = {
      data: {
        month: string;
        accounts: { id: string; name: string; balanceCents: number; projectedCents: number }[];
        selfSpendCents: number;
        openInvoices: {
          cardName: string;
          totalCents: number;
          ownerCents: number;
          thirdPartyCents: number;
        }[];
        openInvoicesTotal: { totalCents: number; ownerCents: number; thirdPartyCents: number };
        duePerPerson: { personId: string; name: string; totalCents: number }[];
        nextMonth: {
          month: string;
          totalCents: number;
          ownerCents: number;
          receivableCents: number;
        };
      };
    };
    const r = await ctx.call<Sum>('GET', '/summary?month=2026-11');
    expect(r.status).toBe(200);
    const d = r.body.data;
    const itau = d.accounts.find((a) => a.id === s.itau.id);
    expect(itau).toMatchObject({ balanceCents: 499000, projectedCents: 492000 });
    expect(d.selfSpendCents).toBe(8000);
    expect(d.openInvoices).toHaveLength(1);
    expect(d.openInvoices[0]).toMatchObject({
      cardName: 'Nubank',
      totalCents: 23000,
      ownerCents: 10000,
      thirdPartyCents: 13000,
    });
    expect(d.openInvoicesTotal).toEqual({
      totalCents: 23000,
      ownerCents: 10000,
      thirdPartyCents: 13000,
    });
    expect(d.duePerPerson.find((p) => p.personId === s.wife.id)?.totalCents).toBe(10000);
    expect(d.duePerPerson.find((p) => p.personId === s.mom.id)?.totalCents).toBe(3000);
    // fatura Nubank (fecha 03/12, vence 10/12) cai no próximo mês
    expect(d.nextMonth).toEqual({
      month: '2026-12',
      totalCents: 23000,
      ownerCents: 10000,
      receivableCents: 13000,
    });
    expect((await ctx.call('GET', '/summary?month=2026')).status).toBe(422);
    expect((await ctx.call<Sum>('GET', '/summary')).body.data.month).toBe('2026-11');
  });

  it('fecha os saldos do mês pela data dos movimentos e dos recebimentos', async () => {
    const ctx = await setup({ now: new Date('2026-12-15T15:00:00Z') });
    const s = await scenario(ctx);
    const r = await ctx.call<{ data: { invoice: { id: string } }[] }>('GET', '/invoices');
    const invoiceId = r.body.data[0]!.invoice.id;
    expect((await ctx.call('POST', `/invoices/${invoiceId}/close`)).status).toBe(200);
    const recs = await ctx.call<{ data: { id: string; personId: string }[] }>(
      'GET',
      '/receivables',
    );
    const rec = recs.body.data.find((item) => item.personId === s.wife.id)!;
    for (const date of ['2026-11-30', '2026-12-01']) {
      expect(
        (
          await ctx.call('POST', `/receivables/${rec.id}/payments`, {
            accountId: s.itau.id,
            amountCents: 1500,
            date,
          })
        ).status,
      ).toBe(201);
    }
    expect(
      (
        await ctx.call('POST', `/invoices/${invoiceId}/payments`, {
          accountId: s.itau.id,
          amountCents: 23000,
          date: '2026-12-10',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await ctx.call('POST', '/transactions', {
          type: 'income',
          description: 'Salário de dezembro',
          accountId: s.itau.id,
          amountCents: 100000,
          date: '2026-12-01',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await ctx.call('POST', '/transactions', {
          type: 'expense',
          description: 'Pendente de dezembro',
          accountId: s.itau.id,
          amountCents: 2000,
          date: '2026-12-01',
          status: 'pending',
        })
      ).status,
    ).toBe(201);

    type Balances = {
      data: { accounts: { id: string; balanceCents: number; projectedCents: number }[] };
    };
    const november = await ctx.call<Balances>('GET', '/summary?month=2026-11');
    const december = await ctx.call<Balances>('GET', '/summary?month=2026-12');
    expect(november.body.data.accounts.find((a) => a.id === s.itau.id)).toMatchObject({
      balanceCents: 500500,
      projectedCents: 493500,
    });
    expect(december.body.data.accounts.find((a) => a.id === s.itau.id)).toMatchObject({
      balanceCents: 579000,
      projectedCents: 570000,
    });
  });
});
