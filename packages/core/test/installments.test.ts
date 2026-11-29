import { describe, expect, it } from 'vitest';
import { planInstallments, splitInstallments } from '../src/installments.ts';

describe('splitInstallments', () => {
  it('R$ 100 em 3x = 33,34 + 33,33 + 33,33', () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
  });
  it('R$ 1.200 em 12x', () => {
    const parts = splitInstallments(120000, 12);
    expect(parts).toHaveLength(12);
    expect(parts.every((p) => p === 10000)).toBe(true);
  });
  it('centavo único', () => {
    expect(splitInstallments(1, 3)).toEqual([1, 0, 0]);
  });
  it('rejeita parâmetros inválidos', () => {
    expect(() => splitInstallments(100, 0)).toThrow();
    expect(() => splitInstallments(100.5, 2)).toThrow();
    expect(() => splitInstallments(-100, 2)).toThrow();
  });
});

describe('planInstallments', () => {
  it('parcelas que começam em 31/01 não deslizam', () => {
    const plan = planInstallments({ totalCents: 30000, count: 3, firstDate: '2026-01-31' });
    expect(plan.map((p) => p.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    expect(plan.map((p) => p.number)).toEqual([1, 2, 3]);
    expect(plan[0]?.invoice).toBeNull();
  });
  it('associa cada parcela a faturas consecutivas', () => {
    const plan = planInstallments({
      totalCents: 120000,
      count: 12,
      firstDate: '2026-11-28',
      card: { closingDay: 3, dueDay: 10 },
    });
    const refs = plan.map((p) => p.invoice?.referenceMonth);
    expect(refs[0]).toBe('2026-12');
    expect(refs[11]).toBe('2027-11');
    expect(new Set(refs).size).toBe(12);
    expect(plan.reduce((a, p) => a + p.amountCents, 0)).toBe(120000);
  });
});
