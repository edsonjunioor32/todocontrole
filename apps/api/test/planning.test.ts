import cron from 'node-cron';
import { describe, expect, it, vi } from 'vitest';
import { runDaily, startCron } from '../src/cron.ts';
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
  it('recusa rateios acima da estimativa ao criar e editar', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const input = {
      description: 'Energia',
      rule: { freq: 'monthly', day: 29 },
      estimatedCents: 100,
      accountId: s.itau.id,
      startDate: '2026-11-01',
    };
    expect(
      (
        await ctx.call('POST', '/recurrences', {
          ...input,
          estimatedCents: 1,
          splits: [
            { personId: s.wife.id, percent: 75 },
            { personId: s.mom.id, percent: 75 },
          ],
        })
      ).status,
    ).toBe(422);
    const created = await ctx.call<R>('POST', '/recurrences', {
      ...input,
      splits: [{ personId: s.wife.id, amountCents: 80 }],
    });
    expect(created.status).toBe(201);
    const path = `/recurrences/${created.body.data.id}`;
    expect((await ctx.call('PATCH', path, { estimatedCents: 79 })).status).toBe(422);
    expect(
      (
        await ctx.call('PATCH', path, {
          splits: [
            { personId: s.wife.id, amountCents: 80 },
            { personId: s.mom.id, percent: 25 },
          ],
        })
      ).status,
    ).toBe(422);
    expect((await ctx.call('GET', path)).body).toMatchObject({
      data: { estimatedCents: 100, splits: [{ personId: s.wife.id, amountCents: 80 }] },
    });
  });

  it('isola e reporta séries com falha, reverte geração parcial e mantém os avisos do cron', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const input = {
      rule: { freq: 'monthly', day: 29 },
      estimatedCents: 100,
      accountId: s.itau.id,
      startDate: '2026-11-01',
    };
    const broken = await ctx.call<R>('POST', '/recurrences', {
      ...input,
      description: 'Série com falha',
    });
    const malformed = await ctx.call<R>('POST', '/recurrences', {
      ...input,
      description: 'Série legada',
    });
    const healthy = await ctx.call<R>('POST', '/recurrences', {
      ...input,
      description: 'Série saudável',
    });
    ctx.sqlite.exec(`
      CREATE TRIGGER fail_recurrence BEFORE INSERT ON transactions
      WHEN NEW.description = 'Série com falha' AND NEW.date = '2026-12-29'
      BEGIN SELECT RAISE(ABORT, 'falha de teste'); END;
    `);
    ctx.sqlite
      .prepare("UPDATE recurrences SET splits_json = '{' WHERE id = ?")
      .run(malformed.body.data.id);
    ctx.sqlite
      .prepare(
        "INSERT INTO channel_connections (id, owner_id, channel, external_id, status, linked_at) VALUES ('rec-test', ?, 'telegram', '123', 'active', CURRENT_TIMESTAMP)",
      )
      .run(ctx.env.OWNER_ID);

    const logger = createLogger({}, true);
    const report = vi.spyOn(logger, 'error');
    const schedule = vi.spyOn(cron, 'schedule').mockImplementation(cron.createTask);
    vi.setSystemTime(new Date('2026-11-28T15:00:00Z'));
    try {
      const stop = startCron(ctx.db, ctx.env.OWNER_ID, logger, ctx.telegram);
      try {
        await schedule.mock.results[0]?.value.execute();
      } finally {
        stop();
      }
    } finally {
      schedule.mockRestore();
      vi.useRealTimers();
    }
    expect(ctx.telegram.last()?.text).toContain('Amanhã vence: Série saudável');
    expect(report).toHaveBeenCalledWith(
      'cron.recurrence_failed',
      expect.objectContaining({ recurrenceId: broken.body.data.id }),
    );
    const run = await ctx.call('POST', '/recurrences/run');
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({
      data: {
        created: 0,
        failures: expect.arrayContaining([
          expect.objectContaining({ recurrenceId: broken.body.data.id }),
          expect.objectContaining({ recurrenceId: malformed.body.data.id }),
        ]),
      },
    });
    const { body } = await ctx.call<{ data: Tx[] }>('GET', '/transactions');
    expect(body.data).toHaveLength(2);
    expect(body.data.every((row) => row.recurrenceId === healthy.body.data.id)).toBe(true);
    expect((await ctx.call('GET', `/recurrences/${broken.body.data.id}`)).body).toMatchObject({
      data: { lastGenerated: null },
    });
  });

  it('reconcilia dia e fim das estimativas futuras e preserva lançamento confirmado', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const { body } = await ctx.call<R>('POST', '/recurrences', {
      description: 'Aluguel',
      rule: { freq: 'monthly', day: 29 },
      estimatedCents: 100,
      accountId: s.itau.id,
      startDate: '2026-11-01',
    });
    const path = `/recurrences/${body.data.id}`;
    await ctx.call('POST', '/recurrences/run');
    const list = async () =>
      (await ctx.call<{ data: Tx[] }>('GET', '/transactions')).body.data
        .filter((row) => row.recurrenceId === body.data.id)
        .sort((a, b) => a.date.localeCompare(b.date));
    const [first, second] = await list();
    expect(
      (await ctx.call('POST', `/transactions/${first!.id}/confirm`, { amountCents: 120 })).status,
    ).toBe(200);
    expect((await ctx.call('PATCH', path, { rule: { freq: 'monthly', day: 28 } })).status).toBe(
      200,
    );
    expect(await list()).toMatchObject([
      { id: first!.id, date: '2026-11-29', estimated: false, amountCents: 120 },
      { date: '2026-12-28', estimated: true },
    ]);
    expect((await ctx.call('PATCH', path, { endDate: '2026-12-01' })).status).toBe(200);
    await ctx.call('POST', '/recurrences/run');
    expect((await list()).map((row) => row.id)).toEqual([first!.id]);
    expect(
      (await ctx.call('PATCH', path, { rule: { freq: 'monthly', day: 29 }, endDate: null })).status,
    ).toBe(200);
    expect((await list()).map((row) => row.date)).toEqual(['2026-11-29', '2026-12-29']);
    expect((await list())[1]?.id).not.toBe(second!.id);
  });

  it('exige escopo de exclusão, mantém a ocorrência excluída fora da série e encerra as seguintes', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const { body } = await ctx.call<R>('POST', '/recurrences', {
      description: 'Feira',
      rule: { freq: 'weekly', day: 0 },
      estimatedCents: 100,
      accountId: s.itau.id,
      startDate: '2026-11-29',
    });
    const path = `/recurrences/${body.data.id}`;
    await ctx.call('POST', '/recurrences/run');
    const list = async () =>
      (await ctx.call<{ data: Tx[] }>('GET', '/transactions')).body.data.sort((a, b) =>
        a.date.localeCompare(b.date),
      );
    const [earlier, deleted, cutoff, confirmed] = await list();
    expect(
      (await ctx.call('POST', `/transactions/${confirmed!.id}/confirm`, { amountCents: 120 }))
        .status,
    ).toBe(200);
    const single = `${path}/occurrences/${deleted!.id}`;
    expect(
      (
        await ctx.raw(`/api${single}`, {
          method: 'DELETE',
          headers: { authorization: `Bearer ${ctx.token}` },
        })
      ).status,
    ).toBe(422);
    expect((await ctx.call('DELETE', `${single}?scope=this`)).status).toBe(200);
    await ctx.call('POST', '/recurrences/run');
    expect((await list()).some((row) => row.id === deleted!.id)).toBe(false);

    expect(
      (await ctx.call('DELETE', `${path}/occurrences/${cutoff!.id}?scope=following`)).status,
    ).toBe(200);
    expect((await ctx.call('GET', path)).body).toMatchObject({ data: { endDate: '2026-12-12' } });
    await ctx.call('POST', '/recurrences/run');
    expect((await list()).map((row) => row.id)).toEqual([earlier!.id, confirmed!.id]);
    expect((await ctx.call('DELETE', path)).status).toBe(204);
    await ctx.call('POST', '/recurrences/run');
    expect((await list()).map((row) => row.id)).toEqual([confirmed!.id]);
  });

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
