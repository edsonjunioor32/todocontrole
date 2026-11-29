import { describe, expect, it } from 'vitest';
import {
  invoiceBalance,
  invoiceForPurchase,
  invoiceForReference,
  invoiceStatus,
  shiftInvoice,
} from '../src/invoice.ts';

const nubank = { closingDay: 3, dueDay: 10 };

describe('invoiceForPurchase', () => {
  it('compra no dia do fechamento fica no ciclo atual', () => {
    expect(invoiceForPurchase('2026-11-03', nubank)).toEqual({
      referenceMonth: '2026-11',
      closingDate: '2026-11-03',
      dueDate: '2026-11-10',
    });
  });
  it('compra no dia seguinte vai para a próxima fatura', () => {
    expect(invoiceForPurchase('2026-11-04', nubank)).toEqual({
      referenceMonth: '2026-12',
      closingDate: '2026-12-03',
      dueDate: '2026-12-10',
    });
  });
  it('vencimento no mês seguinte quando dueDay <= closingDay', () => {
    expect(invoiceForPurchase('2026-11-20', { closingDay: 25, dueDay: 5 })).toEqual({
      referenceMonth: '2026-12',
      closingDate: '2026-11-25',
      dueDate: '2026-12-05',
    });
  });
  it('fechamento dia 31 em fevereiro usa o último dia', () => {
    const card = { closingDay: 31, dueDay: 10 };
    expect(invoiceForPurchase('2026-02-28', card)).toEqual({
      referenceMonth: '2026-03',
      closingDate: '2026-02-28',
      dueDate: '2026-03-10',
    });
    expect(invoiceForPurchase('2026-03-01', card).closingDate).toBe('2026-03-31');
  });
  it('virada de ano', () => {
    expect(invoiceForPurchase('2026-12-20', nubank)).toMatchObject({
      referenceMonth: '2027-01',
      closingDate: '2027-01-03',
    });
  });
  it('rejeita dias inválidos', () => {
    expect(() => invoiceForPurchase('2026-01-01', { closingDay: 0, dueDay: 10 })).toThrow();
    expect(() => invoiceForPurchase('2026-01-01', { closingDay: 5, dueDay: 32 })).toThrow();
  });
});

describe('shiftInvoice / invoiceForReference', () => {
  const card = { closingDay: 31, dueDay: 8 };
  it('desloca n meses mantendo os dias do cartão', () => {
    const first = invoiceForPurchase('2026-01-31', card);
    expect(first.closingDate).toBe('2026-01-31');
    expect(shiftInvoice(first, 1, card)).toEqual({
      referenceMonth: '2026-03',
      closingDate: '2026-02-28',
      dueDate: '2026-03-08',
    });
  });
  it('monta pela referência', () => {
    expect(invoiceForReference('2026-03', card).closingDate).toBe('2026-02-28');
    expect(invoiceForReference('2026-03', nubank).closingDate).toBe('2026-03-03');
  });
});

describe('invoiceBalance', () => {
  it('soma cobranças, créditos e saldo anterior', () => {
    expect(invoiceBalance({ charges: [10000, 5000], credits: [2000], carriedCents: 300 })).toEqual({
      totalCents: 13300,
      payableCents: 13300,
      creditCarryCents: 0,
    });
  });
  it('estorno maior que a fatura gera crédito para a próxima', () => {
    expect(invoiceBalance({ charges: [1000], credits: [5000] })).toEqual({
      totalCents: -4000,
      payableCents: 0,
      creditCarryCents: -4000,
    });
  });
  it('pagamento parcial leva o restante para a próxima', () => {
    expect(invoiceBalance({ charges: [10000], credits: [], paidCents: 6000 })).toEqual({
      totalCents: 10000,
      payableCents: 4000,
      creditCarryCents: 0,
    });
  });
});

describe('invoiceStatus', () => {
  const inv = { closingDate: '2026-11-03', dueDate: '2026-11-10' };
  it('aberta até o fechamento', () => {
    expect(invoiceStatus({ ...inv, totalCents: 100, paidCents: 0 }, '2026-11-03')).toBe('open');
  });
  it('fechada depois do fechamento', () => {
    expect(invoiceStatus({ ...inv, totalCents: 100, paidCents: 0 }, '2026-11-04')).toBe('closed');
  });
  it('parcial e vencida', () => {
    expect(invoiceStatus({ ...inv, totalCents: 100, paidCents: 50 }, '2026-11-05')).toBe('partial');
    expect(invoiceStatus({ ...inv, totalCents: 100, paidCents: 50 }, '2026-11-11')).toBe('overdue');
  });
  it('paga quando quitada ou sem saldo depois de fechar', () => {
    expect(invoiceStatus({ ...inv, totalCents: 100, paidCents: 100 }, '2026-11-11')).toBe('paid');
    expect(invoiceStatus({ ...inv, totalCents: -50, paidCents: 0 }, '2026-11-11')).toBe('paid');
  });
});
