import { describe, expect, it, vi } from 'vitest';
import {
  closedInvoiceIds,
  createApi,
  DELETE_ALL_CONFIRMATION,
  REPLACE_CONFIRMATION,
} from '../src/lib/api.ts';
import { readFileText } from '../src/lib/files.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(...responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  const api = createApi({
    baseUrl: 'https://api.test',
    tokens: { get: () => 'tok', set: () => {} },
    fetch: fetchMock,
  });
  const call = (i: number) => {
    const [url, init] = fetchMock.mock.calls[i]!;
    return {
      url: String(url),
      method: init?.method,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      auth: (init?.headers as Record<string, string>).authorization,
    };
  };
  return { api, call };
}

describe('cliente das rotas novas', () => {
  it('resumo, status de orçamento e telegram usam GET com query', async () => {
    const { api, call } = setup(
      json(200, { data: { month: '2026-11' } }),
      json(200, { data: [] }),
      json(200, { data: { linked: true, chatId: '1', linkedAt: 'x' } }),
    );
    await api.summary('2026-11');
    await api.budgets.status('2026-11');
    const tg = await api.telegram.status();
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/summary?month=2026-11',
      method: 'GET',
    });
    expect(call(1).url).toBe('https://api.test/api/budgets/status?month=2026-11');
    expect(call(2).url).toBe('https://api.test/api/telegram/status');
    expect(tg.linked).toBe(true);
  });

  it('relatórios montam from/to/groupBy/key', async () => {
    const { api, call } = setup(json(200, { data: {} }), json(200, { data: [] }));
    await api.reports.summary({ from: '2026-01-01', to: '2026-03-31', groupBy: 'card' });
    await api.reports.drilldown({
      from: '2026-01-01',
      to: '2026-01-31',
      groupBy: 'category',
      key: 'none',
    });
    expect(call(0).url).toBe(
      'https://api.test/api/reports/summary?from=2026-01-01&to=2026-03-31&groupBy=card',
    );
    expect(call(1).url).toBe(
      'https://api.test/api/reports/drilldown?from=2026-01-01&to=2026-01-31&groupBy=category&key=none',
    );
  });

  it('confirmar pendente, aporte em meta e CRUD de recorrência', async () => {
    const { api, call } = setup(
      json(200, { data: {} }),
      json(201, { data: {} }),
      json(201, { data: {} }),
      new Response(null, { status: 204 }),
    );
    await api.transactions.confirm('t/1', { amountCents: 1234 });
    await api.goals.contribute('g1', { amountCents: -500 });
    await api.recurrences.create({
      description: 'Luz',
      type: 'expense',
      rule: { freq: 'monthly', day: 10 },
      estimatedCents: 15000,
      accountId: 'a1',
      cardId: null,
      categoryId: null,
      splits: [],
      startDate: '2026-11-01',
      endDate: null,
    });
    await api.recurrences.remove('r1');
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/transactions/t%2F1/confirm',
      method: 'POST',
      body: { amountCents: 1234 },
    });
    expect(call(1)).toMatchObject({
      url: 'https://api.test/api/goals/g1/contributions',
      body: { amountCents: -500 },
    });
    expect(call(2)).toMatchObject({ url: 'https://api.test/api/recurrences', method: 'POST' });
    expect(call(3)).toMatchObject({ url: 'https://api.test/api/recurrences/r1', method: 'DELETE' });
  });

  it('ações destrutivas enviam a frase de confirmação', async () => {
    const { api, call } = setup(
      json(200, { data: { deleted: 3 } }),
      json(200, { data: { mode: 'replace', inserted: {} } }),
    );
    expect(await api.transactions.deleteAll(DELETE_ALL_CONFIRMATION)).toEqual({ deleted: 3 });
    await api.imports.backup({ app: 'todocontrole' }, 'replace', REPLACE_CONFIRMATION);
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/transactions/delete-all',
      body: { confirm: 'EXCLUIR TUDO' },
    });
    expect(call(1).body).toEqual({
      backup: { app: 'todocontrole' },
      mode: 'replace',
      confirm: 'SUBSTITUIR TUDO',
    });
  });

  it('importações de extrato e do app antigo', async () => {
    const { api, call } = setup(
      json(200, { data: { dryRun: true } }),
      json(200, { data: { dryRun: true } }),
    );
    await api.imports.statement({ content: 'x', accountId: 'a1', dryRun: true });
    await api.imports.legacy({ accounts: [] }, true);
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/import/statement',
      body: { dryRun: true },
    });
    expect(call(1)).toMatchObject({
      url: 'https://api.test/api/import/legacy',
      body: { state: { accounts: [] }, dryRun: true },
    });
  });

  it('exportação baixa Blob com Authorization e propaga erro', async () => {
    const { api, call } = setup(
      new Response('id;descricao\n', { status: 200, headers: { 'content-type': 'text/csv' } }),
      json(500, { error: 'falhou' }),
    );
    const blob = await api.exports.csv();
    expect(blob.size).toBeGreaterThan(0);
    expect(await readFileText(blob)).toContain('descricao');
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/export/transactions.csv',
      auth: 'Bearer tok',
    });
    await expect(api.exports.json()).rejects.toThrow('falhou');
  });

  it('transactions.get usa GET com id codificado e propaga 404', async () => {
    const { api, call } = setup(
      json(200, { data: { id: 'a/b' } }),
      json(404, { error: 'Lançamento não encontrado' }),
    );
    await expect(api.transactions.get('a/b')).resolves.toEqual({ id: 'a/b' });
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/transactions/a%2Fb',
      method: 'GET',
    });
    await expect(api.transactions.get('x')).rejects.toMatchObject({
      status: 404,
      message: 'Lançamento não encontrado',
    });
  });

  it('transactions.update envia scope e expõe 409 invoice_closed', async () => {
    const { api, call } = setup(
      json(409, { error: 'invoice_closed', invoiceIds: ['inv1', 'inv2'] }),
      json(200, { data: { id: 't1' } }),
      json(200, { data: { id: 't1' } }),
    );
    const splits = [{ personId: 'p1', percent: 100 }];
    const err = await api.transactions
      .update('t1', { splits }, 'following')
      .catch((e: unknown) => e);
    expect(closedInvoiceIds(err)).toEqual(['inv1', 'inv2']);
    expect(call(0)).toMatchObject({
      url: 'https://api.test/api/transactions/t1?scope=following',
      method: 'PATCH',
      body: { splits },
    });
    await api.transactions.update('t1', { splits, confirmClosedInvoices: true }, 'all');
    expect(call(1)).toMatchObject({
      url: 'https://api.test/api/transactions/t1?scope=all',
      body: { splits, confirmClosedInvoices: true },
    });
    await api.transactions.update('t1', { splits });
    expect(call(2).url).toBe('https://api.test/api/transactions/t1');
    expect(closedInvoiceIds(new Error('x'))).toBeNull();
  });
});
