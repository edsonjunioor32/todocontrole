import { describe, expect, it, vi } from 'vitest';
import { seed, setup } from './helpers.ts';

type Backup = { app: string; version: number; exportedAt: string; data: Record<string, unknown[]> };

const OFX = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105<TRNAMT>-123.45<FITID>F1<MEMO>Supermercado
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261106<TRNAMT>5000.00<FITID>F2<NAME>Salario
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('exportação e restauração', () => {
  it('exporta JSON versionado e CSV; restaura em modo replace com confirmação', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado; "bom"',
      amountCents: 12345,
      date: '2026-11-10',
      cardId: s.nubank.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    await ctx.call('POST', '/goals', { name: 'Viagem', targetCents: 1000 });
    const exp = await ctx.call<Backup>('GET', '/export');
    expect(exp.body).toMatchObject({ app: 'todocontrole', version: 2, schema: 1 });
    expect(exp.body.data.transactions).toHaveLength(1);
    expect(exp.body.data.transactionSplits).toHaveLength(2);
    expect(exp.body.data.goals).toHaveLength(1);
    expect(exp.body.data).not.toHaveProperty('sessions');

    const csv = await ctx.raw('/api/export/transactions.csv', {
      headers: { authorization: `Bearer ${ctx.token}` },
    });
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/);
    const text = await csv.text();
    expect(text.split('\n')[0]).toBe(
      'data;descricao;tipo;valor;status;categoria;conta;cartao;fatura;parte_titular;terceiros',
    );
    expect(text).toContain('"Mercado; ""bom"""');
    expect(text).toContain('123,45');

    const other = await setup();
    await seed(other);
    const before = (await other.call<Backup>('GET', '/export')).body.data;
    expect(
      (await other.call('POST', '/import/backup', { mode: 'replace', backup: exp.body })).status,
    ).toBe(422);
    const bad = structuredClone(exp.body);
    ((bad.data.transactions as unknown[])[0] as Record<string, unknown>).campoInexistente = 1;
    expect(
      (
        await other.call('POST', '/import/backup', {
          mode: 'replace',
          confirm: 'SUBSTITUIR TUDO',
          backup: bad,
        })
      ).status,
    ).toBe(422);
    const badFk = structuredClone(exp.body);
    ((badFk.data.transactions as unknown[])[0] as Record<string, unknown>).cardId = 'inexistente';
    expect(
      (
        await other.call('POST', '/import/backup', {
          mode: 'replace',
          confirm: 'SUBSTITUIR TUDO',
          backup: badFk,
        })
      ).status,
    ).toBe(422);
    expect((await other.call<Backup>('GET', '/export')).body.data).toEqual(before);

    const ok = await other.call<{ data: { inserted: Record<string, number> } }>(
      'POST',
      '/import/backup',
      { mode: 'replace', confirm: 'SUBSTITUIR TUDO', backup: exp.body },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.data.inserted.transactions).toBe(1);
    const people = (await other.call<{ data: { isSelf: boolean }[] }>('GET', '/people')).body.data;
    expect(people.filter((p) => p.isSelf)).toHaveLength(1);
    expect((await other.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(
      1,
    );

    const merge = await other.call<{ data: { inserted: Record<string, number> } }>(
      'POST',
      '/import/backup',
      { mode: 'merge', backup: exp.body },
    );
    expect(merge.body.data.inserted.transactions).toBe(0);
  });

  it.each(['accounts', 'transactionSplits', 'settings'])(
    'recusa replace sem a seção %s antes de escrever no banco',
    async (section) => {
      const ctx = await setup();
      const s = await seed(ctx);
      await ctx.call('POST', '/transactions', {
        type: 'expense',
        description: 'Lançamento a preservar',
        amountCents: 100,
        date: '2026-11-10',
        accountId: s.itau.id,
      });
      const { body: before } = await ctx.call<Backup>('GET', '/export');
      const incomplete = structuredClone(before);
      delete incomplete.data[section];
      const transaction = vi.spyOn(ctx.db, 'transaction');

      const result = await ctx.call('POST', '/import/backup', {
        mode: 'replace',
        confirm: 'SUBSTITUIR TUDO',
        backup: incomplete,
      });

      expect(result.status).toBe(422);
      expect(JSON.stringify(result.body)).toContain(section);
      expect(transaction).not.toHaveBeenCalled();
      transaction.mockRestore();
      expect((await ctx.call<Backup>('GET', '/export')).body.data).toEqual(before.data);
    },
  );

  it('aceita merge parcial deliberado e preserva as seções omitidas', async () => {
    const ctx = await setup();
    await seed(ctx);
    const { body: before } = await ctx.call<Backup>('GET', '/export');
    const source = await setup();
    await source.call('POST', '/goals', { name: 'Viagem', targetCents: 1000 });
    const { body: exported } = await source.call<Backup>('GET', '/export');
    const result = await ctx.call('POST', '/import/backup', {
      mode: 'merge',
      backup: { ...exported, data: { goals: exported.data.goals } },
    });

    expect(result.status).toBe(200);
    const { body: after } = await ctx.call<Backup>('GET', '/export');
    expect(after.data).toEqual({
      ...before.data,
      goals: [expect.objectContaining({ name: 'Viagem', targetCents: 1000 })],
    });
  });
});

describe('importação de extratos', () => {
  it('mantém FITIDs distintos com os mesmos dados em importações sobrepostas', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const statement = (ids: string[]) =>
      `<OFX>${ids
        .map((id) => `<STMTTRN><DTPOSTED>20261105<TRNAMT>-50.00<FITID>${id}<MEMO>Padaria</STMTTRN>`)
        .join('')}</OFX>`;
    const path = '/import/statement';
    const first = await ctx.call('POST', path, {
      content: statement(['A']),
      accountId: s.itau.id,
      dryRun: false,
    });
    expect(first.body).toMatchObject({ data: { created: 1 } });

    const next = { content: statement(['B', 'A', 'B']), accountId: s.itau.id };
    const preview = await ctx.call('POST', path, next);
    expect(preview.body).toMatchObject({
      data: {
        toImport: 1,
        duplicates: 2,
        rows: [
          { fitId: 'B', duplicate: false, reason: null },
          { fitId: 'A', duplicate: true, reason: 'fitid' },
          { fitId: 'B', duplicate: true, reason: 'fitid' },
        ],
      },
    });
    const saved = await ctx.call('POST', path, { ...next, dryRun: false });
    expect(saved.body).toMatchObject({ data: { created: 1, duplicates: 2 } });
    const replay = await ctx.call('POST', path, { ...next, dryRun: false });
    expect(replay.body).toMatchObject({ data: { created: 0, duplicates: 3 } });
    const otherTarget = await ctx.call('POST', path, {
      content: next.content,
      cardId: s.nubank.id,
    });
    expect(otherTarget.body).toMatchObject({ data: { toImport: 2, duplicates: 1 } });
    const changed = await ctx.call('POST', path, {
      content: statement(['A']).replace('20261105', '20261106'),
      accountId: s.itau.id,
    });
    expect(changed.body).toMatchObject({ data: { toImport: 0, duplicates: 1 } });
  });

  it('mantém a deduplicação por ocorrência no OFX sem FITID', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const row = '<STMTTRN><DTPOSTED>20261105<TRNAMT>-50.00<MEMO>Padaria</STMTTRN>';
    const input = { content: `<OFX>${row}${row}</OFX>`, accountId: s.itau.id, dryRun: false };
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Padaria',
      amountCents: 5000,
      date: '2026-11-05',
      accountId: s.itau.id,
    });

    const saved = await ctx.call('POST', '/import/statement', input);
    expect(saved.body).toMatchObject({ data: { created: 1, duplicates: 1 } });
    const replay = await ctx.call('POST', '/import/statement', input);
    expect(replay.body).toMatchObject({ data: { created: 0, duplicates: 2 } });
  });

  it('OFX em conta: dryRun, gravação e deduplicação por FITID e hash', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    type Imp = {
      data: {
        dryRun: boolean;
        total: number;
        toImport: number;
        duplicates: number;
        created: number;
        errors: string[];
      };
    };
    const dry = await ctx.call<Imp>('POST', '/import/statement', {
      content: OFX,
      accountId: s.itau.id,
    });
    expect(dry.body.data).toMatchObject({
      dryRun: true,
      total: 2,
      toImport: 2,
      duplicates: 0,
      created: 0,
    });
    expect((await ctx.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(0);

    const real = await ctx.call<Imp>('POST', '/import/statement', {
      content: OFX,
      accountId: s.itau.id,
      dryRun: false,
    });
    expect(real.body.data).toMatchObject({ created: 2 });
    const again = await ctx.call<Imp>('POST', '/import/statement', {
      content: OFX,
      accountId: s.itau.id,
      dryRun: false,
    });
    expect(again.body.data).toMatchObject({ duplicates: 2, created: 0 });
    const txs = (
      await ctx.call<{ data: { type: string; amountCents: number; source: string }[] }>(
        'GET',
        '/transactions',
      )
    ).body.data;
    expect(txs.map((t) => [t.type, t.amountCents, t.source]).sort()).toEqual([
      ['expense', 12345, 'ofx'],
      ['income', 500000, 'ofx'],
    ]);

    // mesmo lançamento digitado à mão é reconhecido pelo hash
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'UBER  trip',
      amountCents: 2000,
      date: '2026-11-20',
      cardId: s.nubank.id,
    });
    const csv =
      'Data;Descrição;Valor\n20/11/2026;Uber trip;-20,00\n21/11/2026;Estorno loja;15,00\nruim;x;1';
    const card = await ctx.call<Imp>('POST', '/import/statement', {
      content: csv,
      format: 'csv',
      cardId: s.nubank.id,
      dryRun: false,
    });
    expect(card.body.data).toMatchObject({ total: 2, duplicates: 1, created: 1 });
    expect(card.body.data.errors).toHaveLength(1);
    expect((await ctx.call('POST', '/import/statement', { content: csv })).status).toBe(422);
    expect(
      (await ctx.call('POST', '/import/statement', { content: csv, accountId: 'nao' })).status,
    ).toBe(404);
  });

  it('fatura Ourocard fixa a referência, preserva parcelas e confere o total', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const invoiceText = `
      Vencimento
      Saldo fatura anterior R$ 4.509,56
      dezembro 01/12/2026
      Fatura fechada em 17/11/2026
      Lançamentos nesta fatura
      03/11 PGTO DEBITO CONTA 3165 BR R$ -4.509,56
      16/11 DESC AUTOMATICO ANUD. TIT-PARC 04/12 BR R$ -24,00
      28/11 MERCADOLIVRE* PARC 12/12 SERRA BR R$ 212,41
      Total da Fatura R$ 188,41
      Página 3/4
    `;
    const dry = await ctx.call<{
      data: {
        referenceMonth: string;
        expectedTotalCents: number;
        calculatedTotalCents: number;
        totalMatches: boolean;
        ignoredRows: number;
        rows: { installmentNumber?: number; installmentCount?: number }[];
      };
    }>('POST', '/import/statement', {
      content: invoiceText,
      format: 'ourocard',
      cardId: s.nubank.id,
    });
    expect(dry.status).toBe(200);
    expect(dry.body.data).toMatchObject({
      referenceMonth: '2026-12',
      expectedTotalCents: 18841,
      calculatedTotalCents: 18841,
      totalMatches: true,
      ignoredRows: 1,
    });
    expect(dry.body.data.rows.find((r) => r.installmentNumber === 12)).toMatchObject({
      installmentCount: 12,
    });

    const real = await ctx.call<{ data: { created: number } }>('POST', '/import/statement', {
      content: invoiceText,
      format: 'ourocard',
      cardId: s.nubank.id,
      dryRun: false,
    });
    expect(real.body.data.created).toBe(2);
    const invoices = await ctx.call<{
      data: { invoice: { referenceMonth: string }; totalCents: number }[];
    }>('GET', `/invoices?cardId=${s.nubank.id}`);
    expect(invoices.body.data.find((i) => i.invoice.referenceMonth === '2026-12')).toMatchObject({
      totalCents: 18841,
    });
  });

  it('Ourocard prevê o remanejamento e mantém o ID do lançamento confirmado', async () => {
    const ctx = await setup();
    const { nubank, mercado } = await seed(ctx);
    const path = '/import/statement';
    const old = await ctx.call('POST', path, {
      content: 'Data;Descrição;Valor\n12/11/2026;Padaria;-50,00',
      cardId: nubank.id,
      invoiceReferenceMonth: '2026-11',
      dryRun: false,
    });
    expect(old.body).toMatchObject({ data: { created: 1 } });
    const exported = async () => (await ctx.call<Backup>('GET', '/export')).body.data;
    const before = await exported();
    const input = {
      content: `Vencimento 01/12/2026
Fatura fechada em 17/11/2026
Saldo fatura anterior R$ 0,00
Lançamentos nesta fatura
12/11 Padaria R$ 50,00
Total da Fatura R$ 50,00`,
      format: 'ourocard',
      cardId: nubank.id,
      categoryId: mercado.id,
    };
    const preview = await ctx.call('POST', path, input);
    expect(preview.body).toMatchObject({
      data: { toImport: 1, corrected: 0, rows: [{ duplicate: false, reason: 'invoice' }] },
    });
    expect(await exported()).toEqual(before);

    const saved = await ctx.call('POST', path, { ...input, dryRun: false });
    expect(saved.body).toMatchObject({ data: { created: 0, corrected: 1 } });
    const after = await exported();
    const afterInvoices = after.invoices ?? [];
    const afterTransactions = after.transactions ?? [];
    const beforeTransactions = before.transactions ?? [];
    const restoredDecember = afterInvoices.find(
      (invoice) => (invoice as { referenceMonth: string }).referenceMonth === '2026-12',
    ) as { id: string } | undefined;
    expect(restoredDecember).toBeDefined();
    expect(afterTransactions).toHaveLength(1);
    expect(afterTransactions[0]).toMatchObject({
      id: (beforeTransactions[0] as { id: string }).id,
      invoiceId: restoredDecember?.id,
      categoryId: mercado.id,
    });
    expect(after.transactionSplits).toEqual(before.transactionSplits);
    const replay = await ctx.call('POST', path, { ...input, dryRun: false });
    expect(replay.body).toMatchObject({ data: { created: 0, corrected: 0, duplicates: 1 } });
  });
});

describe('importador do app antigo', () => {
  const legacy = {
    version: 3,
    accounts: [
      { id: 'acc1', name: 'Conta principal', type: 'Conta corrente', openingBalance: 100.5 },
    ],
    cards: [{ id: 'card1', name: 'Nubank UV', limit: 8000, closingDay: 25, dueDay: 7 }],
    categories: [
      { id: 'cat-food', name: 'Alimentação', parentId: '' },
      { id: 'cat-mkt', name: 'Mercado', parentId: 'cat-food' },
      { id: 'cat-third', name: 'Despesas de terceiros', excludeFromPersonalTotals: true },
    ],
    budgets: [{ id: 'b1', month: '2026-11', categoryId: 'cat-food', amount: 1400 }],
    goals: [{ id: 'g1', name: 'Viagem', target: 6000, saved: 3200 }],
    bills: [
      {
        id: 'bill1',
        description: 'Internet',
        amount: 149.9,
        dueDate: '2026-11-15',
        recurring: true,
      },
    ],
    transactions: [
      {
        id: 't1',
        date: '2026-11-03',
        description: 'Mercado',
        type: 'expense',
        amount: 489.3,
        cardId: 'card1',
        categoryId: 'cat-mkt',
        billingMonth: '2026-12',
      },
      {
        id: 't2',
        date: '2026-11-04',
        description: 'Presente',
        type: 'expense',
        amount: 100,
        cardId: 'card1',
        categoryId: 'cat-third',
      },
      {
        id: 't3',
        date: '2026-11-05',
        description: 'Salário',
        type: 'income',
        amount: 1000,
        accountId: 'acc1',
      },
      {
        id: 't4',
        date: '2026-11-06',
        description: 'Transf',
        type: 'transfer',
        amount: 50,
        fromAccountId: 'acc1',
        toAccountId: 'acc1',
      },
    ],
  };

  it('dryRun gera relatório; gravação converte e bloqueia segunda importação', async () => {
    const ctx = await setup();
    type L = {
      data: { dryRun: boolean; report: { counts: Record<string, number>; warnings: string[] } };
    };
    const dry = await ctx.call<L>('POST', '/import/legacy', { state: legacy });
    expect(dry.body.data.dryRun).toBe(true);
    expect(dry.body.data.report.counts).toMatchObject({
      accounts: 1,
      cards: 1,
      categories: 2,
      transactions: 4,
      thirdParty: 1,
    });
    expect((await ctx.call<{ data: unknown[] }>('GET', '/accounts')).body.data).toHaveLength(0);
    expect((await ctx.call('POST', '/import/legacy', { state: { version: 2 } })).status).toBe(422);

    const real = await ctx.call<L>('POST', '/import/legacy', { state: legacy, dryRun: false });
    expect(real.status).toBe(200);
    const accs = (
      await ctx.call<{ data: { name: string; openingBalanceCents: number }[] }>('GET', '/accounts')
    ).body.data;
    expect(accs[0]).toMatchObject({ name: 'Conta principal', openingBalanceCents: 10050 });
    const cats = (
      await ctx.call<{ data: { id: string; name: string; parentId: string | null }[] }>(
        'GET',
        '/categories',
      )
    ).body.data;
    const food = cats.find((c) => c.name === 'Alimentação');
    expect(cats.find((c) => c.name === 'Mercado')?.parentId).toBe(food?.id);
    const people = (await ctx.call<{ data: { id: string; name: string }[] }>('GET', '/people')).body
      .data;
    const third = people.find((p) => p.name === 'Terceiros');
    expect(third).toBeDefined();
    const txs = (
      await ctx.call<{
        data: {
          description: string;
          invoiceId: string | null;
          splits: { personId: string; amountCents: number }[];
        }[];
      }>('GET', '/transactions')
    ).body.data;
    expect(txs).toHaveLength(5); // transferência vira 2 pernas
    const presente = txs.find((t) => t.description === 'Presente');
    expect(presente?.splits).toEqual([
      expect.objectContaining({ personId: third?.id, amountCents: 10000 }),
    ]);
    const invs = (
      await ctx.call<{ data: { invoice: { id: string; referenceMonth: string } }[] }>(
        'GET',
        '/invoices',
      )
    ).body.data;
    const mercado = txs.find((t) => t.description === 'Mercado');
    expect(invs.find((i) => i.invoice.id === mercado?.invoiceId)?.invoice.referenceMonth).toBe(
      '2026-12',
    );
    expect((await ctx.call<{ data: unknown[] }>('GET', '/recurrences')).body.data).toHaveLength(1);
    expect((await ctx.call<{ data: unknown[] }>('GET', '/goals')).body.data).toHaveLength(1);
    expect((await ctx.call<{ data: unknown[] }>('GET', '/budgets')).body.data).toHaveLength(1);
    const sum = await ctx.call<{ data: { accounts: { balanceCents: number }[] } }>(
      'GET',
      '/summary?month=2026-11',
    );
    expect(sum.body.data.accounts[0]?.balanceCents).toBe(110050);

    expect(
      (await ctx.call('POST', '/import/legacy', { state: legacy, dryRun: false })).status,
    ).toBe(409);
  });
});
