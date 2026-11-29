import { describe, expect, it } from 'vitest';
import { runDaily } from '../src/cron.ts';
import { createLogger } from '../src/lib/logger.ts';
import { seed, setup } from './helpers.ts';

type R = { data: { id: string } };
type Tx = {
  id: string;
  status: string;
  estimated: boolean;
  amountCents: number;
  date: string;
  recurrenceId: string | null;
  splits: { personId: string; amountCents: number }[];
};

describe('orçamentos', () => {
  it('CRUD, duplicidade e status do titular incluindo subcategorias', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const food = (
      await ctx.call<R>('POST', '/categories', { name: 'Alimentação', kind: 'expense' })
    ).body.data;
    const sub = (
      await ctx.call<R>('POST', '/categories', {
        name: 'Feira',
        kind: 'expense',
        parentId: food.id,
      })
    ).body.data;
    expect(
      (await ctx.call('POST', '/budgets', { categoryId: food.id, month: '2026-13', limitCents: 1 }))
        .status,
    ).toBe(422);
    expect(
      (await ctx.call('POST', '/budgets', { categoryId: 'nada', month: '2026-11', limitCents: 1 }))
        .status,
    ).toBe(404);
    const b = await ctx.call<R>('POST', '/budgets', {
      categoryId: food.id,
      month: '2026-11',
      limitCents: 10000,
    });
    expect(b.status).toBe(201);
    expect(
      (
        await ctx.call('POST', '/budgets', {
          categoryId: food.id,
          month: '2026-11',
          limitCents: 5,
        })
      ).status,
    ).toBe(409);

    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Feira',
      amountCents: 6000,
      date: '2026-11-10',
      cardId: s.nubank.id,
      categoryId: sub.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Restaurante',
      amountCents: 5000,
      date: '2026-11-11',
      accountId: s.itau.id,
      categoryId: food.id,
    });
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Outro mês',
      amountCents: 9999,
      date: '2026-10-11',
      accountId: s.itau.id,
      categoryId: food.id,
    });

    const st = await ctx.call<{
      data: {
        budgetId: string;
        categoryName: string;
        spentCents: number;
        percent: number;
        level: string;
      }[];
    }>('GET', '/budgets/status?month=2026-11');
    expect(st.body.data).toHaveLength(1);
    expect(st.body.data[0]).toMatchObject({
      categoryName: 'Alimentação',
      spentCents: 8000,
      percent: 80,
      level: 'warning',
    });
    expect((await ctx.call('GET', '/budgets/status?month=x')).status).toBe(422);

    const patched = await ctx.call<{ data: { limitCents: number } }>(
      'PATCH',
      `/budgets/${b.body.data.id}`,
      { limitCents: 20000 },
    );
    expect(patched.body.data.limitCents).toBe(20000);
    expect((await ctx.call('DELETE', `/budgets/${b.body.data.id}`)).status).toBe(204);
    expect(
      (
        await ctx.call('POST', '/budgets', {
          categoryId: food.id,
          month: '2026-11',
          limitCents: 300,
        })
      ).status,
    ).toBe(201);
  });
});

describe('metas', () => {
  it('CRUD e aportes', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    expect((await ctx.call('POST', '/goals', { name: 'x', targetCents: 0 })).status).toBe(422);
    const g = await ctx.call<{ data: { id: string; currentCents: number } }>('POST', '/goals', {
      name: 'Viagem',
      targetCents: 100000,
      deadline: '2027-06-01',
      color: '#06b6d4',
      accountId: s.itau.id,
    });
    expect(g.status).toBe(201);
    const id = g.body.data.id;
    const c = await ctx.call<{ data: { currentCents: number; progressPercent: number } }>(
      'POST',
      `/goals/${id}/contributions`,
      { amountCents: 25000 },
    );
    expect(c.status).toBe(201);
    expect(c.body.data).toMatchObject({ currentCents: 25000, progressPercent: 25 });
    expect(
      (await ctx.call('POST', `/goals/${id}/contributions`, { amountCents: -30000 })).status,
    ).toBe(422);
    await ctx.call('POST', `/goals/${id}/contributions`, { amountCents: -5000, note: 'resgate' });
    const list = await ctx.call<{
      data: { id: string; currentCents: number; contributions: unknown[] }[];
    }>('GET', '/goals');
    expect(list.body.data[0]).toMatchObject({ currentCents: 20000 });
    expect(list.body.data[0]?.contributions).toHaveLength(2);
    expect(
      (await ctx.call<{ data: { name: string } }>('PATCH', `/goals/${id}`, { name: 'Japão' })).body
        .data.name,
    ).toBe('Japão');
    expect((await ctx.call('DELETE', `/goals/${id}`)).status).toBe(204);
    expect((await ctx.call('POST', `/goals/${id}/contributions`, { amountCents: 1 })).status).toBe(
      404,
    );
  });
});

describe('recorrências', () => {
  it('CRUD, geração idempotente de pendentes e confirmação do valor real', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    expect(
      (
        await ctx.call('POST', '/recurrences', {
          description: 'Luz',
          rule: { freq: 'monthly', day: 29 },
          estimatedCents: 100,
          startDate: '2026-01-01',
        })
      ).status,
    ).toBe(422);
    const rec = await ctx.call<{
      data: { id: string; rule: { freq: string; day: number }; splits: unknown[] };
    }>('POST', '/recurrences', {
      description: 'Aluguel',
      rule: { freq: 'monthly', day: 29 },
      estimatedCents: 150000,
      accountId: s.itau.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
      startDate: '2026-01-01',
    });
    expect(rec.status).toBe(201);
    expect(rec.body.data.rule).toEqual({ freq: 'monthly', day: 29 });
    await ctx.call('POST', '/recurrences', {
      description: 'Streaming',
      rule: { freq: 'monthly', day: 5 },
      estimatedCents: 4000,
      cardId: s.nubank.id,
      startDate: '2026-11-01',
    });
    expect(
      (
        await ctx.call('POST', '/recurrences', {
          description: 'Cartão inexistente',
          rule: { freq: 'monthly', day: 5 },
          estimatedCents: 4000,
          cardId: 'nao-existe',
          startDate: '2026-11-01',
        })
      ).status,
    ).toBe(404);

    const run1 = await ctx.call<{ data: { created: number } }>('POST', '/recurrences/run');
    // janela: início do mês corrente até hoje+31 → aluguel 29/11 e 29/12, streaming 05/11 e 05/12
    expect(run1.body.data.created).toBe(4);
    const run2 = await ctx.call<{ data: { created: number } }>('POST', '/recurrences/run');
    expect(run2.body.data.created).toBe(0);
    expect(
      runDaily(ctx.db, ctx.env.OWNER_ID, new Date('2026-11-28T15:00:00Z'), createLogger({}, true))
        .recurrences,
    ).toBe(0);

    const txs = (await ctx.call<{ data: Tx[] }>('GET', '/transactions')).body.data;
    const pend = txs.filter((t) => t.recurrenceId === rec.body.data.id);
    expect(pend.map((t) => t.date).sort()).toEqual(['2026-11-29', '2026-12-29']);
    expect(pend.every((t) => t.status === 'pending' && t.estimated)).toBe(true);
    const first = pend.find((t) => t.date === '2026-11-29') as Tx;
    expect(first.splits.find((x) => x.personId === s.wife.id)?.amountCents).toBe(75000);

    const conf = await ctx.call<{ data: Tx }>('POST', `/transactions/${first.id}/confirm`, {
      amountCents: 160000,
    });
    expect(conf.status).toBe(200);
    expect(conf.body.data).toMatchObject({ status: 'paid', estimated: false, amountCents: 160000 });
    expect(conf.body.data.splits.find((x) => x.personId === s.wife.id)?.amountCents).toBe(80000);
    expect((await ctx.call('POST', `/transactions/${first.id}/confirm`, {})).status).toBe(409);

    // excluir um pendente não o recria
    const second = pend.find((t) => t.date === '2026-12-29') as Tx;
    await ctx.call('DELETE', `/transactions/${second.id}`);
    expect(
      (await ctx.call<{ data: { created: number } }>('POST', '/recurrences/run')).body.data.created,
    ).toBe(0);

    const list = await ctx.call<{ data: { id: string }[] }>('GET', '/recurrences');
    expect(list.body.data).toHaveLength(2);
    const patched = await ctx.call<{ data: { estimatedCents: number; rule: { day: number } } }>(
      'PATCH',
      `/recurrences/${rec.body.data.id}`,
      { estimatedCents: 170000, rule: { freq: 'monthly', day: 30 } },
    );
    expect(patched.body.data).toMatchObject({ estimatedCents: 170000, rule: { day: 30 } });
    expect(
      (await ctx.call('PATCH', `/recurrences/${rec.body.data.id}`, { accountId: null })).status,
    ).toBe(422);
    expect((await ctx.call('DELETE', `/recurrences/${rec.body.data.id}`)).status).toBe(204);
    expect((await ctx.call('GET', `/recurrences/${rec.body.data.id}`)).status).toBe(404);
  });
});

describe('exclusão protegida', () => {
  it('exige a frase exata, faz exclusão lógica e audita', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'A',
      amountCents: 100,
      date: '2026-11-10',
      accountId: s.itau.id,
    });
    expect(
      (await ctx.call('POST', '/transactions/delete-all', { confirm: 'excluir tudo' })).status,
    ).toBe(422);
    const r = await ctx.call<{ data: { deleted: number } }>('POST', '/transactions/delete-all', {
      confirm: 'EXCLUIR TUDO',
    });
    expect(r.body.data.deleted).toBe(1);
    expect((await ctx.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(0);
    const kept = ctx.sqlite
      .prepare('select count(*) as n from transactions where deleted_at is not null')
      .get() as { n: number };
    expect(kept.n).toBe(1);
    const audit = ctx.sqlite
      .prepare("select count(*) as n from audit_log where action = 'delete_all'")
      .get() as { n: number };
    expect(audit.n).toBe(1);
  });
});
