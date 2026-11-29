import { describe, expect, it } from 'vitest';
import { buildShares, parsePercentBp } from '../src/lib/splits.ts';
import {
  accountBalances,
  nextMonthProjection,
  owedByPerson,
  ownerSpend,
} from '../src/lib/summary.ts';
import type { InvoiceSummary, Transaction } from '../src/lib/types.ts';

const tx = (p: Partial<Transaction>): Transaction => ({
  id: 'x',
  type: 'expense',
  description: 'd',
  amountCents: 0,
  date: '2026-03-10',
  accountId: null,
  cardId: null,
  invoiceId: null,
  categoryId: null,
  status: 'paid',
  installmentGroupId: null,
  installmentNumber: null,
  installmentCount: null,
  source: 'app',
  note: null,
  splits: [],
  ...p,
});

describe('resumos da tela inicial', () => {
  it('saldo considera só pagos; pendentes viram previsto', () => {
    const [b] = accountBalances(
      [
        {
          id: 'a',
          name: 'C',
          type: 'checking',
          openingBalanceCents: 10000,
          color: null,
          archived: false,
        },
      ],
      [
        tx({ accountId: 'a', type: 'income', amountCents: 5000 }),
        tx({ accountId: 'a', amountCents: 1234 }),
        tx({ accountId: 'a', amountCents: 1000, status: 'pending' }),
      ],
    );
    expect(b?.balanceCents).toBe(13766);
    expect(b?.forecastCents).toBe(12766);
  });

  it('gastos do titular somam só a parte dele e abatem estornos', () => {
    const txs = [
      tx({
        splits: [
          { id: '1', transactionId: 'x', personId: 'me', amountCents: 501 },
          { id: '2', transactionId: 'x', personId: 'ana', amountCents: 500 },
        ],
      }),
      tx({
        type: 'refund',
        splits: [{ id: '3', transactionId: 'x', personId: 'me', amountCents: -100 }],
      }),
      tx({
        date: '2026-04-01',
        splits: [{ id: '4', transactionId: 'x', personId: 'me', amountCents: 999 }],
      }),
    ];
    expect(ownerSpend(txs, '2026-03', 'me')).toBe(401);
  });

  it('projeção do próximo mês usa vencimento da fatura', () => {
    const inv = { invoice: { id: 'i1', dueDate: '2026-04-12' } } as InvoiceSummary;
    const p = nextMonthProjection(
      [
        tx({
          invoiceId: 'i1',
          splits: [
            { id: '1', transactionId: 'x', personId: 'me', amountCents: 700 },
            { id: '2', transactionId: 'x', personId: 'ana', amountCents: 300 },
          ],
        }),
      ],
      [inv],
      'me',
      '2026-03-20',
    );
    expect(p).toEqual({
      month: '2026-04',
      totalCents: 1000,
      ownerCents: 700,
      receivableCents: 300,
    });
  });

  it('quanto cada pessoa deve ignora recebíveis quitados', () => {
    const m = owedByPerson([
      {
        id: 'r1',
        personId: 'ana',
        invoiceId: 'i',
        amountCents: 1000,
        receivedCents: 400,
        status: 'partial',
        createdAt: '',
      },
      {
        id: 'r2',
        personId: 'ana',
        invoiceId: 'j',
        amountCents: 500,
        receivedCents: 500,
        status: 'received',
        createdAt: '',
      },
    ]);
    expect(m.get('ana')).toBe(600);
  });

  it('percentual pt-BR vira pontos-base inteiros', () => {
    expect(parsePercentBp('33,33')).toBe(3333);
    expect(parsePercentBp('101')).toBeNull();
    expect(buildShares({ mode: 'person', personId: 'ana', percent: '', custom: {} })).toEqual({
      ok: true,
      shares: [{ personId: 'ana', percent: 100 }],
    });
  });
});
