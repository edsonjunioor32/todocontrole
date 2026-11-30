import { describe, expect, it } from 'vitest';
import { buildShares, parsePercentBp } from '../src/lib/splits.ts';
import { owedByPerson } from '../src/lib/summary.ts';

describe('resumos da tela inicial', () => {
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
