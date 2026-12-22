import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditLog, invoices, receivables, transactions } from '../src/db/schema.ts';
import {
  createMcpToken,
  listMcpTokens,
  revokeMcpToken,
  rotateMcpToken,
} from '../src/mcp/tokens.ts';
import { seed, setup, type Ctx } from './helpers.ts';

const OWNER = 'owner';

interface RpcResponse {
  status: number;
  body: {
    result?: {
      tools?: { name: string }[];
      content?: { type: string; text: string }[];
      isError?: boolean;
      serverInfo?: { name: string };
    };
    error?: { code: number; message: string };
  } | null;
}

async function rpc(
  ctx: Ctx,
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
): Promise<RpcResponse> {
  const res = await ctx.raw('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  let body: RpcResponse['body'] = null;
  try {
    body = text ? (JSON.parse(text) as RpcResponse['body']) : null;
  } catch {
    body = null; // ex.: 404 em texto puro quando o MCP está desligado
  }
  return { status: res.status, body };
}

const callTool = (ctx: Ctx, token: string, name: string, args: Record<string, unknown> = {}) =>
  rpc(ctx, token, 'tools/call', { name, arguments: args });

function toolData<T>(r: RpcResponse): T {
  expect(r.status).toBe(200);
  expect(r.body?.result?.isError).not.toBe(true);
  return JSON.parse(r.body?.result?.content?.[0]?.text ?? 'null') as T;
}

async function setupMcp() {
  const ctx = await setup({ mcpEnabled: true });
  const ids = await seed(ctx);
  const read = createMcpToken(ctx.db, OWNER, 'leitor', 'read');
  const write = createMcpToken(ctx.db, OWNER, 'escritor', 'read_write');
  return { ctx, ids, read, write };
}

describe('MCP remoto', () => {
  it('nasce desligado: sem MCP_ENABLED, /mcp é 404', async () => {
    const ctx = await setup();
    const r = await rpc(ctx, null, 'tools/list');
    expect(r.status).toBe(404);
  });

  it('401 sem token, com token inválido e com token revogado; GET é 405', async () => {
    const { ctx, read } = await setupMcp();
    expect((await rpc(ctx, null, 'tools/list')).status).toBe(401);
    expect((await rpc(ctx, 'tcm_token-invalido-qualquer', 'tools/list')).status).toBe(401);
    expect(revokeMcpToken(ctx.db, OWNER, 'leitor')).toBe(true);
    expect((await rpc(ctx, read.token, 'tools/list')).status).toBe(401);
    const get = await ctx.raw('/mcp', {
      headers: { authorization: `Bearer ${read.token}` },
    });
    expect(get.status).toBe(405);
  });

  it('initialize + tools/list por escopo + leitura ponta a ponta', async () => {
    const { ctx, read, write } = await setupMcp();
    const init = await rpc(ctx, read.token, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'teste', version: '0' },
    });
    expect(init.status).toBe(200);
    expect(init.body?.result?.serverInfo?.name).toBe('todocontrole');

    const readTools = (await rpc(ctx, read.token, 'tools/list')).body?.result?.tools?.map(
      (t) => t.name,
    );
    expect(readTools).toContain('summary_month');
    expect(readTools).toContain('transactions_list');
    expect(readTools).not.toContain('transaction_create');

    const writeTools = (await rpc(ctx, write.token, 'tools/list')).body?.result?.tools?.map(
      (t) => t.name,
    );
    expect(writeTools).toContain('transaction_create');
    expect(writeTools).toContain('invoice_payment_create');
    // nada destrutivo nem administrativo
    expect(writeTools?.some((n) => /delete|export|import|backup/.test(n))).toBe(false);

    const summary = toolData<{ month: string }>(
      await callTool(ctx, read.token, 'summary_month', { month: '2026-11' }),
    );
    expect(summary.month).toBe('2026-11');
  });

  it('escopo read não escreve', async () => {
    const { ctx, ids, read } = await setupMcp();
    const r = await callTool(ctx, read.token, 'transaction_create', {
      idempotency_key: 'k-read',
      type: 'expense',
      description: 'Não deve entrar',
      amountCents: 1000,
      date: '2026-11-28',
      accountId: ids.itau.id,
    });
    expect(r.body?.error ?? r.body?.result?.isError).toBeTruthy();
    expect(ctx.db.select().from(transactions).all()).toHaveLength(0);
  });

  it('transaction_create idempotente, com auditoria do cliente MCP', async () => {
    const { ctx, ids, write } = await setupMcp();
    const args = {
      idempotency_key: 'compra-1',
      type: 'expense',
      description: 'Mercado MCP',
      amountCents: 12345,
      date: '2026-11-28',
      accountId: ids.itau.id,
      categoryId: ids.mercado.id,
    };
    const first = toolData<{ transactionIds: string[]; idempotent: boolean }>(
      await callTool(ctx, write.token, 'transaction_create', args),
    );
    const second = toolData<{ transactionIds: string[]; idempotent: boolean }>(
      await callTool(ctx, write.token, 'transaction_create', args),
    );
    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.transactionIds).toEqual(first.transactionIds);
    const rows = ctx.db.select().from(transactions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe('mcp');
    const audits = ctx.db.select().from(auditLog).all();
    expect(audits.some((a) => a.actor === 'mcp:escritor' && a.action === 'create')).toBe(true);

    const listed = toolData<{ id: string }[]>(
      await callTool(ctx, write.token, 'transactions_list', { text: 'mercado mcp', limit: 5 }),
    );
    expect(listed).toHaveLength(1);
  });

  it('pagamento de fatura idempotente e recebível idempotente', async () => {
    const { ctx, ids, write } = await setupMcp();
    toolData(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'cartao-1',
        type: 'expense',
        description: 'Compra cartão',
        amountCents: 20000,
        date: '2026-11-20',
        cardId: ids.nubank.id,
      }),
    );
    const invoices = toolData<{ id: string; payableCents: number; dueDate: string }[]>(
      await callTool(ctx, write.token, 'invoices_list', {}),
    );
    expect(invoices).toHaveLength(1);
    const invoice = invoices[0] as { id: string; payableCents: number };
    expect(invoice.payableCents).toBe(20000);

    const payArgs = {
      idempotency_key: 'pag-1',
      invoiceId: invoice.id,
      amountCents: 20000,
      accountId: ids.itau.id,
      date: '2026-11-28',
    };
    const paid = toolData<{ payableCents: number }>(
      await callTool(ctx, write.token, 'invoice_payment_create', payArgs),
    );
    const replay = toolData<{ payableCents: number }>(
      await callTool(ctx, write.token, 'invoice_payment_create', payArgs),
    );
    expect(paid.payableCents).toBe(0);
    expect(replay.payableCents).toBe(0);
    expect(
      ctx.db
        .select()
        .from(transactions)
        .all()
        .filter((t) => t.type === 'invoice_payment'),
    ).toHaveLength(1);

    ctx.db
      .insert(receivables)
      .values({ id: 'recv-1', ownerId: OWNER, personId: ids.wife.id, amountCents: 5000 })
      .run();
    const recvArgs = {
      idempotency_key: 'recv-pag-1',
      receivableId: 'recv-1',
      amountCents: 5000,
      date: '2026-11-28',
      accountId: ids.itau.id,
    };
    toolData(await callTool(ctx, write.token, 'receivable_payment_create', recvArgs));
    const again = toolData<{ receivedCents: number; status: string }>(
      await callTool(ctx, write.token, 'receivable_payment_create', recvArgs),
    );
    expect(again.receivedCents).toBe(5000);
    expect(again.status).toBe('received');
  });

  it('budget_upsert atualiza sem duplicar; meta e contribuição idempotentes', async () => {
    const { ctx, ids, write } = await setupMcp();
    toolData(
      await callTool(ctx, write.token, 'budget_upsert', {
        categoryId: ids.mercado.id,
        month: '2026-11',
        limitCents: 100000,
      }),
    );
    toolData(
      await callTool(ctx, write.token, 'budget_upsert', {
        categoryId: ids.mercado.id,
        month: '2026-11',
        limitCents: 120000,
      }),
    );
    const budgets = toolData<{ limitCents: number }[]>(
      await callTool(ctx, write.token, 'budgets_status', { month: '2026-11' }),
    );
    expect(budgets).toHaveLength(1);
    expect(budgets[0]?.limitCents).toBe(120000);

    const goal = toolData<{ id: string }>(
      await callTool(ctx, write.token, 'goal_create', {
        idempotency_key: 'meta-1',
        name: 'Reserva',
        targetCents: 500000,
      }),
    );
    const goalReplay = toolData<{ id: string }>(
      await callTool(ctx, write.token, 'goal_create', {
        idempotency_key: 'meta-1',
        name: 'Reserva',
        targetCents: 500000,
      }),
    );
    expect(goalReplay.id).toBe(goal.id);

    const contrib = {
      idempotency_key: 'aporte-1',
      goalId: goal.id,
      amountCents: 10000,
      date: '2026-11-28',
    };
    toolData(await callTool(ctx, write.token, 'goal_contribution_create', contrib));
    const after = toolData<{ currentCents: number }>(
      await callTool(ctx, write.token, 'goal_contribution_create', contrib),
    );
    expect(after.currentCents).toBe(10000);
  });

  it('transaction_update só campos seguros, com auditoria', async () => {
    const { ctx, ids, write } = await setupMcp();
    const created = toolData<{ transactionIds: string[] }>(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'upd-1',
        type: 'expense',
        description: 'Original',
        amountCents: 3000,
        date: '2026-11-28',
        accountId: ids.itau.id,
      }),
    );
    const id = created.transactionIds[0] as string;
    const updated = toolData<{ description: string; amountCents: number }>(
      await callTool(ctx, write.token, 'transaction_update', {
        id,
        description: 'Corrigida',
        categoryId: ids.mercado.id,
      }),
    );
    expect(updated.description).toBe('Corrigida');
    expect(updated.amountCents).toBe(3000);
  });

  it('transaction_update recusa fatura fechada e status em pagamento de fatura', async () => {
    const { ctx, ids, write } = await setupMcp();
    const created = toolData<{ transactionIds: string[] }>(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'closed-1',
        type: 'expense',
        description: 'Compra cartão fechada',
        amountCents: 10000,
        date: '2026-11-20',
        cardId: ids.nubank.id,
      }),
    );
    const txId = created.transactionIds[0] as string;
    const tx = ctx.db.select().from(transactions).where(eq(transactions.id, txId)).get();
    const invoiceId = tx?.invoiceId as string;
    expect(invoiceId).toBeTruthy();

    // status em lançamento de cartão é recusado mesmo com fatura aberta
    const statusCard = await callTool(ctx, write.token, 'transaction_update', {
      id: txId,
      status: 'paid',
    });
    expect(statusCard.body?.result?.isError).toBe(true);

    toolData(
      await callTool(ctx, write.token, 'invoice_payment_create', {
        idempotency_key: 'closed-pay-1',
        invoiceId,
        amountCents: 10000,
        accountId: ids.itau.id,
        date: '2026-11-28',
      }),
    );
    const payment = ctx.db
      .select()
      .from(transactions)
      .all()
      .find((t) => t.type === 'invoice_payment');
    expect(payment).toBeTruthy();
    const statusPayment = await callTool(ctx, write.token, 'transaction_update', {
      id: payment?.id,
      status: 'pending',
    });
    expect(statusPayment.body?.result?.isError).toBe(true);
    expect(
      ctx.db
        .select()
        .from(transactions)
        .where(eq(transactions.id, payment?.id as string))
        .get()?.status,
    ).toBe('paid');

    ctx.db.update(invoices).set({ status: 'closed' }).where(eq(invoices.id, invoiceId)).run();
    const closed = await callTool(ctx, write.token, 'transaction_update', {
      id: txId,
      description: 'Não deve gravar',
    });
    expect(closed.body?.result?.isError).toBe(true);
    expect(closed.body?.result?.content?.[0]?.text).toContain('invoice_closed');
    expect(
      ctx.db.select().from(transactions).where(eq(transactions.id, txId)).get()?.description,
    ).toBe('Compra cartão fechada');
  });

  it('transaction_create concorrente com mesma chave não duplica', async () => {
    const { ctx, ids, write } = await setupMcp();
    const args = {
      idempotency_key: 'conc-1',
      type: 'expense',
      description: 'Concorrente MCP',
      amountCents: 5000,
      date: '2026-11-28',
      accountId: ids.itau.id,
    };
    const [a, b] = await Promise.all([
      callTool(ctx, write.token, 'transaction_create', args),
      callTool(ctx, write.token, 'transaction_create', args),
    ]);
    const first = toolData<{ transactionIds: string[] }>(a);
    const second = toolData<{ transactionIds: string[] }>(b);
    expect(second.transactionIds).toEqual(first.transactionIds);
    expect(ctx.db.select().from(transactions).all()).toHaveLength(1);
    // mesma chave, payload diferente: conflito, sem nova linha
    const clash = await callTool(ctx, write.token, 'transaction_create', {
      ...args,
      amountCents: 6000,
    });
    expect(clash.body?.result?.isError).toBe(true);
    expect(ctx.db.select().from(transactions).all()).toHaveLength(1);
  });

  it('tokens: list não vaza segredo e rotate revoga o antigo', async () => {
    const { ctx, read } = await setupMcp();
    const listed = listMcpTokens(ctx.db, OWNER);
    expect(listed.map((t) => t.name).sort()).toEqual(['escritor', 'leitor']);
    expect(JSON.stringify(listed)).not.toContain(read.token);
    expect(JSON.stringify(listed)).not.toMatch(/[0-9a-f]{64}/);

    const rotated = rotateMcpToken(ctx.db, OWNER, 'leitor');
    expect(rotated.token).not.toBe(read.token);
    expect((await rpc(ctx, read.token, 'tools/list')).status).toBe(401);
    expect((await rpc(ctx, rotated.token, 'tools/list')).status).toBe(200);
  });

  it('M1: criar em fatura fechada recalcula recebíveis (MCP e web)', async () => {
    const { ctx, ids, write } = await setupMcp();
    const created = toolData<{ transactionIds: string[] }>(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'm1-base',
        type: 'expense',
        description: 'Base fechada',
        amountCents: 20000,
        date: '2026-11-20',
        cardId: ids.nubank.id,
        splits: [{ personId: ids.wife.id, percent: 50 }],
      }),
    );
    const tx = ctx.db
      .select()
      .from(transactions)
      .where(eq(transactions.id, created.transactionIds[0] as string))
      .get();
    const invoiceId = tx?.invoiceId as string;
    await ctx.call('POST', `/invoices/${invoiceId}/close`);
    const rec = () =>
      ctx.db
        .select()
        .from(receivables)
        .all()
        .find((r) => r.personId === ids.wife.id);
    expect(rec()?.amountCents).toBe(10000);

    toolData(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'm1-mcp',
        type: 'expense',
        description: 'Extra MCP fechada',
        amountCents: 10000,
        date: '2026-11-20',
        cardId: ids.nubank.id,
        splits: [{ personId: ids.wife.id, percent: 50 }],
      }),
    );
    expect(rec()?.amountCents).toBe(15000);

    const web = await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Extra web fechada',
      amountCents: 10000,
      date: '2026-11-20',
      cardId: ids.nubank.id,
      splits: [{ personId: ids.wife.id, percent: 50 }],
    });
    expect(web.status).toBe(201);
    expect(rec()?.amountCents).toBe(20000);
  });

  it('M2/M3: annotations destrutivas e schema estrito no update', async () => {
    const { ctx, ids, write } = await setupMcp();
    const tools = (await rpc(ctx, write.token, 'tools/list')).body?.result?.tools as unknown as {
      name: string;
      annotations?: { destructiveHint?: boolean };
    }[];
    expect(tools.find((t) => t.name === 'transaction_update')?.annotations?.destructiveHint).toBe(
      true,
    );
    expect(tools.find((t) => t.name === 'budget_upsert')?.annotations?.destructiveHint).toBe(true);

    const created = toolData<{ transactionIds: string[] }>(
      await callTool(ctx, write.token, 'transaction_create', {
        idempotency_key: 'm3-1',
        type: 'expense',
        description: 'Estrito',
        amountCents: 3000,
        date: '2026-11-28',
        accountId: ids.itau.id,
      }),
    );
    const r = await callTool(ctx, write.token, 'transaction_update', {
      id: created.transactionIds[0],
      amountCents: 9999,
      note: 'não grava',
    });
    expect(r.body?.error ?? r.body?.result?.isError).toBeTruthy();
    const row = ctx.db.select().from(transactions).all()[0];
    expect(row?.amountCents).toBe(3000);
    expect(row?.note).toBeNull();
  });

  it('M4/M5/M6: chave excluída informada, regex único e escopo por cliente', async () => {
    const { ctx, ids, write } = await setupMcp();
    const args = {
      idempotency_key: 'm4-1',
      type: 'expense',
      description: 'Será excluído',
      amountCents: 4000,
      date: '2026-11-28',
      accountId: ids.itau.id,
    };
    const first = toolData<{ transactionIds: string[] }>(
      await callTool(ctx, write.token, 'transaction_create', args),
    );
    await ctx.call('DELETE', `/transactions/${first.transactionIds[0]}`);
    const replay = toolData<{ idempotent: boolean; deleted?: boolean }>(
      await callTool(ctx, write.token, 'transaction_create', args),
    );
    expect(replay.idempotent).toBe(true);
    expect(replay.deleted).toBe(true);
    expect(ctx.db.select().from(transactions).all()).toHaveLength(1);

    const spaced = await callTool(ctx, write.token, 'transaction_create', {
      ...args,
      idempotency_key: 'com espaço',
      description: 'Espaço',
    });
    expect(spaced.body?.error ?? spaced.body?.result?.isError).toBeTruthy();

    const other = createMcpToken(ctx.db, OWNER, 'outro', 'read_write');
    const shared = { ...args, idempotency_key: 'mesma-chave', description: 'Cliente A' };
    toolData(await callTool(ctx, write.token, 'transaction_create', shared));
    const secondClient = toolData<{ idempotent: boolean }>(
      await callTool(ctx, other.token, 'transaction_create', {
        ...shared,
        description: 'Cliente B',
        amountCents: 5000,
      }),
    );
    expect(secondClient.idempotent).toBe(false);
  });

  it('M7: rate limit conta chamadas do lote, não só o POST', async () => {
    const { ctx, write } = await setupMcp();
    const batch = Array.from({ length: 121 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'tools/list',
      params: {},
    }));
    const res = await ctx.raw('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${write.token}`,
      },
      body: JSON.stringify(batch),
    });
    expect(res.status).toBe(429);
  });

  it('M8: rotate não reativa cliente revogado', async () => {
    const { ctx, read } = await setupMcp();
    expect(revokeMcpToken(ctx.db, OWNER, 'leitor')).toBe(true);
    expect(() => rotateMcpToken(ctx.db, OWNER, 'leitor')).toThrow(/revogado/);
    expect((await rpc(ctx, read.token, 'tools/list')).status).toBe(401);
  });

  it('B2 (0004): índice único no banco barra duplicata MCP de mesma chave/prefixo sem afetar outros canais', async () => {
    const { ctx, ids } = await setupMcp();
    const insertRaw = (
      id: string,
      source: string,
      sourceRef: string,
      installmentNumber: number | null = null,
    ) =>
      ctx.db
        .insert(transactions)
        .values({
          id,
          ownerId: OWNER,
          type: 'expense',
          description: `Raw ${id}`,
          amountCents: 1000,
          date: '2026-11-28',
          accountId: ids.itau.id,
          source,
          sourceRef,
          installmentNumber,
        })
        .run();

    // Mesmo owner + mesmo prefixo MCP (mesmo payload ou payload divergente) = erro UNIQUE no SQLite.
    insertRaw('b2-1', 'mcp', 'mcp-tx-aaaaaaaaaaaaaaaaaaaaaaaa.1111111111111111');
    expect(() =>
      insertRaw('b2-2', 'mcp', 'mcp-tx-aaaaaaaaaaaaaaaaaaaaaaaa.1111111111111111'),
    ).toThrow(/UNIQUE constraint failed/);
    expect(() =>
      insertRaw('b2-3', 'mcp', 'mcp-tx-aaaaaaaaaaaaaaaaaaaaaaaa.2222222222222222'),
    ).toThrow(/UNIQUE constraint failed/);

    // Parcelas distintas (1, 2) do mesmo lançamento MCP continuam permitidas; repetida falha.
    insertRaw('b2-p1', 'mcp', 'mcp-tx-bbbbbbbbbbbbbbbbbbbbbbbb.1111111111111111', 1);
    insertRaw('b2-p2', 'mcp', 'mcp-tx-bbbbbbbbbbbbbbbbbbbbbbbb.1111111111111111', 2);
    expect(() =>
      insertRaw('b2-p2-dup', 'mcp', 'mcp-tx-bbbbbbbbbbbbbbbbbbbbbbbb.9999999999999999', 2),
    ).toThrow(/UNIQUE constraint failed/);

    // Prefixos distintos (ex.: clientes MCP diferentes, M6) são permitidos.
    insertRaw('b2-c2', 'mcp', 'mcp-tx-cccccccccccccccccccccccc.1111111111111111');

    // Registros fora do MCP (ex.: legados/web/app) não são afetados pelo índice parcial.
    insertRaw('b2-app-1', 'app', 'legacy-dup-ref');
    insertRaw('b2-app-2', 'app', 'legacy-dup-ref');
  });

  it('N1: recusa 401 sem token antes de ler o corpo da requisição', async () => {
    const { ctx } = await setupMcp();
    let bodyRead = false;
    const payload = new TextEncoder().encode(
      JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      ]),
    );
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyRead = true;
          controller.enqueue(payload);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const cloneSpy = vi.spyOn(req, 'clone');
    const res = await ctx.app.fetch(req);
    expect(res.status).toBe(401);
    expect(cloneSpy).not.toHaveBeenCalled();
    expect(bodyRead).toBe(false);
    expect(req.bodyUsed).toBe(false);
  });
});
