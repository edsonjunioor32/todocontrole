import { describe, expect, it } from 'vitest';
import { summarizeMonthlyExpenses, type MonthlyExpenseTransaction } from '../src/monthly.ts';

const tx = (over: Partial<MonthlyExpenseTransaction>): MonthlyExpenseTransaction => ({
  id: 't',
  description: 'x',
  amountCents: 100,
  date: '2026-12-01',
  type: 'expense',
  status: 'paid',
  categoryId: null,
  accountId: null,
  cardId: null,
  invoiceId: null,
  installmentNumber: null,
  installmentCount: null,
  selfShareCents: null,
  ...over,
});

const invoices = [
  { id: 'inv-dez', cardId: 'c1', referenceMonth: '2026-12', status: 'open', payableCents: 15000 },
  { id: 'inv-nov', cardId: 'c1', referenceMonth: '2026-11', status: 'paid', payableCents: 0 },
  { id: 'inv-c2', cardId: 'c2', referenceMonth: '2026-12', status: 'open', payableCents: 5000 },
];

describe('summarizeMonthlyExpenses', () => {
  const transactions = [
    tx({
      id: 'p',
      cardId: 'c1',
      invoiceId: 'inv-dez',
      amountCents: 10000,
      installmentNumber: 4,
      installmentCount: 10,
      selfShareCents: 10000,
    }),
    tx({
      id: 'r',
      cardId: 'c1',
      invoiceId: 'inv-dez',
      amountCents: 2000,
      type: 'refund',
      selfShareCents: 2000,
    }),
    tx({ id: 'old', cardId: 'c1', invoiceId: 'inv-nov', amountCents: 999 }),
    tx({
      id: 'pay',
      cardId: 'c1',
      invoiceId: 'inv-dez',
      amountCents: 500,
      type: 'invoice_payment',
    }),
    tx({
      id: 'c2',
      cardId: 'c2',
      invoiceId: 'inv-c2',
      amountCents: 2000,
      selfShareCents: 2000,
      categoryId: 'food',
    }),
    tx({
      id: 'escola',
      accountId: 'a1',
      amountCents: 10000,
      selfShareCents: 2000,
      status: 'pending',
      date: '2026-12-10',
    }),
    tx({ id: 'nov-conta', accountId: 'a1', amountCents: 777, date: '2026-11-30' }),
    tx({ id: 'renda', accountId: 'a1', amountCents: 777, type: 'income' }),
  ];

  it('agrega faturas pelo mês de referência e contas pela data, separando bruto e minha parte', () => {
    const s = summarizeMonthlyExpenses({ month: '2026-12', transactions, invoices });
    expect(s.totalCents).toBe(10000 - 2000 + 2000 + 10000);
    expect(s.selfCents).toBe(10000 - 2000 + 2000 + 2000);
    expect(s.payableCents).toBe(15000 + 5000 + 10000);
    expect(s.groups.map((g) => g.key)).toEqual(['card:inv-dez', 'card:inv-c2', 'account:a1']);
    expect(s.groups[0]?.items.map((i) => i.id)).toEqual(['p', 'r']);
    expect(s.groups[0]).toMatchObject({ totalCents: 8000, selfCents: 8000, invoiceStatus: 'open' });
  });

  it('cardId filtra só itens daquele cartão (sem contas)', () => {
    const s = summarizeMonthlyExpenses({ month: '2026-12', cardId: 'c2', transactions, invoices });
    expect(s.groups.map((g) => g.key)).toEqual(['card:inv-c2']);
    expect(s.totalCents).toBe(2000);
  });

  it('filtros de categoria e origem; pendentes recalculados com categoria', () => {
    const food = summarizeMonthlyExpenses({
      month: '2026-12',
      categoryId: 'food',
      transactions,
      invoices,
    });
    expect(food.totalCents).toBe(2000);
    expect(food.payableCents).toBe(0);
    const acc = summarizeMonthlyExpenses({
      month: '2026-12',
      source: 'accounts',
      transactions,
      invoices,
    });
    expect(acc.groups.map((g) => g.key)).toEqual(['account:a1']);
    const cards = summarizeMonthlyExpenses({
      month: '2026-12',
      source: 'cards',
      transactions,
      invoices,
    });
    expect(cards.groups.every((g) => g.source === 'card')).toBe(true);
  });

  it('divisão 50/50: bruto 200, minha parte 100', () => {
    const s = summarizeMonthlyExpenses({
      month: '2026-12',
      invoices: [],
      transactions: [
        tx({ id: 'a', accountId: 'a1', amountCents: 10000, selfShareCents: 5000 }),
        tx({ id: 'b', accountId: null, amountCents: 10000, selfShareCents: 5000 }),
      ],
    });
    expect(s.totalCents).toBe(20000);
    expect(s.selfCents).toBe(10000);
    expect(s.groups.map((g) => g.key)).toEqual(['account:a1', 'account:none']);
  });

  it('sem splits informados a parte do titular é o valor integral', () => {
    const s = summarizeMonthlyExpenses({
      month: '2026-12',
      invoices: [],
      transactions: [tx({ id: 'a', accountId: 'a1' })],
    });
    expect(s.selfCents).toBe(100);
  });

  it('mês vazio', () => {
    expect(summarizeMonthlyExpenses({ month: '2027-01', transactions, invoices })).toEqual({
      month: '2027-01',
      totalCents: 0,
      selfCents: 0,
      payableCents: 0,
      groups: [],
    });
  });
});

describe('summarizeMonthlyExpenses: shares opcional', () => {
  it('shares é repassado ao item sem alterar totais', () => {
    const base = tx({
      id: 'a',
      accountId: 'acc',
      amountCents: 4000,
      type: 'refund',
      selfShareCents: 2000,
    });
    const withShares = tx({
      ...base,
      shares: [
        { personId: 'self', amountCents: -2000 },
        { personId: 'ana', amountCents: -2000 },
      ],
    });
    const plain = summarizeMonthlyExpenses({
      month: '2026-12',
      transactions: [base],
      invoices: [],
    });
    const rich = summarizeMonthlyExpenses({
      month: '2026-12',
      transactions: [withShares],
      invoices: [],
    });
    expect(rich.totalCents).toBe(plain.totalCents);
    expect(rich.selfCents).toBe(plain.selfCents);
    expect(rich.groups[0]?.items[0]?.shares).toEqual(withShares.shares);
    expect(plain.groups[0]?.items[0]?.shares).toBeUndefined();
  });
});
