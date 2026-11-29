import { describe, expect, it } from 'vitest';
import { accountBalance, groupKeysOf, summarizeReport, type ReportRow } from '../src/reports.ts';

const SELF = 'me';
const rows: ReportRow[] = [
  {
    id: '1',
    type: 'expense',
    amountCents: 1000,
    date: '2026-10-05',
    categoryId: 'food',
    cardId: 'nu',
    accountId: null,
    splits: [
      { personId: SELF, amountCents: 500 },
      { personId: 'ana', amountCents: 500 },
    ],
  },
  {
    id: '2',
    type: 'income',
    amountCents: 5000,
    date: '2026-11-01',
    categoryId: null,
    cardId: null,
    accountId: 'itau',
    splits: [{ personId: SELF, amountCents: 5000 }],
  },
  {
    id: '3',
    type: 'refund',
    amountCents: 200,
    date: '2026-11-02',
    categoryId: 'food',
    cardId: 'nu',
    accountId: null,
    splits: [{ personId: SELF, amountCents: -200 }],
  },
  {
    id: '4',
    type: 'invoice_payment',
    amountCents: 999,
    date: '2026-11-02',
    categoryId: null,
    cardId: 'nu',
    accountId: 'itau',
    splits: [],
  },
];

describe('summarizeReport', () => {
  it('totais e grupos por categoria', () => {
    const r = summarizeReport(rows, 'category', SELF);
    expect(r.totals).toEqual({
      expenseCents: 1000,
      refundCents: 200,
      netExpenseCents: 800,
      incomeCents: 5000,
      selfExpenseCents: 300,
      thirdPartyExpenseCents: 500,
      count: 3,
    });
    const food = r.groups.find((g) => g.key === 'food');
    expect(food).toMatchObject({
      netExpenseCents: 800,
      selfExpenseCents: 300,
      thirdPartyExpenseCents: 500,
      count: 2,
    });
    expect(r.groups.find((g) => g.key === 'none')).toMatchObject({ incomeCents: 5000 });
  });
  it('agrupa por mês, cartão, conta e pessoa', () => {
    expect(
      summarizeReport(rows, 'month', SELF)
        .groups.map((g) => g.key)
        .sort(),
    ).toEqual(['2026-10', '2026-11']);
    expect(
      summarizeReport(rows, 'card', SELF)
        .groups.map((g) => g.key)
        .sort(),
    ).toEqual(['none', 'nu']);
    expect(
      summarizeReport(rows, 'account', SELF)
        .groups.map((g) => g.key)
        .sort(),
    ).toEqual(['itau', 'none']);
    const byPerson = summarizeReport(rows, 'person', SELF).groups;
    expect(byPerson.find((g) => g.key === 'ana')).toMatchObject({
      netExpenseCents: 500,
      selfExpenseCents: 0,
      thirdPartyExpenseCents: 500,
    });
    expect(byPerson.find((g) => g.key === SELF)).toMatchObject({
      netExpenseCents: 300,
      incomeCents: 5000,
    });
  });
  it('groupKeysOf', () => {
    expect(groupKeysOf(rows[0] as ReportRow, 'person')).toEqual([SELF, 'ana']);
    expect(groupKeysOf({ ...(rows[0] as ReportRow), splits: [] }, 'person')).toEqual(['none']);
    expect(groupKeysOf(rows[1] as ReportRow, 'card')).toEqual(['none']);
  });
});

describe('accountBalance', () => {
  it('soma entradas e saídas', () => {
    expect(
      accountBalance(1000, [
        { type: 'income', amountCents: 500 },
        { type: 'expense', amountCents: 200 },
        { type: 'invoice_payment', amountCents: 100 },
        { type: 'transfer', amountCents: 50 },
        { type: 'transfer', amountCents: 70, direction: 'in' },
        { type: 'refund', amountCents: 30 },
      ]),
    ).toBe(1250);
  });
});
