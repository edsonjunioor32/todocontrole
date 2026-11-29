import { describe, expect, it } from 'vitest';
import {
  applyReceivablePayment,
  billingSummary,
  receivableStatus,
  receivablesByInvoice,
} from '../src/receivables.ts';

describe('receivablesByInvoice', () => {
  it('agrupa por pessoa e fatura, ignorando o titular', () => {
    const r = receivablesByInvoice(
      [
        {
          invoiceId: 'i1',
          splits: [
            { personId: 'me', amountCents: 100 },
            { personId: 'w', amountCents: 100 },
          ],
        },
        {
          invoiceId: 'i1',
          splits: [
            { personId: 'w', amountCents: 50 },
            { personId: 'mae', amountCents: 300 },
          ],
        },
        { invoiceId: 'i2', splits: [{ personId: 'w', amountCents: 70 }] },
        { invoiceId: 'i1', splits: [{ personId: 'mae', amountCents: -300 }] },
      ],
      'me',
    );
    expect(r).toEqual([
      { personId: 'w', invoiceId: 'i1', amountCents: 150 },
      { personId: 'w', invoiceId: 'i2', amountCents: 70 },
    ]);
  });
});

describe('receivableStatus e pagamento', () => {
  it('status', () => {
    expect(receivableStatus(100, 0)).toBe('pending');
    expect(receivableStatus(100, 40)).toBe('partial');
    expect(receivableStatus(100, 100)).toBe('received');
  });
  it('aplica pagamento parcial e total', () => {
    expect(applyReceivablePayment({ amountCents: 100, receivedCents: 0 }, 40)).toEqual({
      receivedCents: 40,
      status: 'partial',
    });
    expect(applyReceivablePayment({ amountCents: 100, receivedCents: 40 }, 60)).toEqual({
      receivedCents: 100,
      status: 'received',
    });
  });
  it('rejeita pagamento acima do saldo ou não positivo', () => {
    expect(() => applyReceivablePayment({ amountCents: 100, receivedCents: 90 }, 20)).toThrow();
    expect(() => applyReceivablePayment({ amountCents: 100, receivedCents: 0 }, 0)).toThrow();
  });
});

describe('billingSummary', () => {
  it('gera texto de cobrança', () => {
    const text = billingSummary({
      personName: 'Mãe',
      invoiceLabel: 'Nubank 12/2026',
      items: [
        { description: 'Tênis (1/3)', amountCents: 20000 },
        { description: 'Farmácia', amountCents: 3590 },
      ],
      pixKey: 'pix@exemplo.com',
    });
    expect(text).toContain('Mãe');
    expect(text).toContain('Tênis (1/3): R$ 200,00');
    expect(text).toContain('Total: R$ 235,90');
    expect(text).toContain('Pix: pix@exemplo.com');
    expect(billingSummary({ personName: 'X', invoiceLabel: 'L', items: [] })).not.toContain('Pix');
  });
});
