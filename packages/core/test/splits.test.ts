import { describe, expect, it } from 'vitest';
import { assertSplitsSum, computeSplits } from '../src/splits.ts';

const ME = 'me';

describe('computeSplits', () => {
  it('100% do titular por padrão', () => {
    expect(computeSplits(23000, ME, [])).toEqual([{ personId: ME, amountCents: 23000 }]);
  });
  it('metade com esposa', () => {
    expect(computeSplits(23000, ME, [{ personId: 'w', percent: 50 }])).toEqual([
      { personId: 'w', amountCents: 11500 },
      { personId: ME, amountCents: 11500 },
    ]);
  });
  it('resto ao titular em divisão ímpar', () => {
    expect(computeSplits(1001, ME, [{ personId: 'w', percent: 50 }])).toEqual([
      { personId: 'w', amountCents: 500 },
      { personId: ME, amountCents: 501 },
    ]);
  });
  it('divisão de R$ 0,01', () => {
    expect(computeSplits(1, ME, [{ personId: 'w', percent: 50 }])).toEqual([
      { personId: ME, amountCents: 1 },
    ]);
  });
  it('100% de outra pessoa', () => {
    expect(computeSplits(60000, ME, [{ personId: 'mae', percent: 100 }])).toEqual([
      { personId: 'mae', amountCents: 60000 },
    ]);
  });
  it('percentual decimal e valor fixo', () => {
    expect(
      computeSplits(10000, ME, [
        { personId: 'a', percent: 33.33 },
        { personId: 'b', amountCents: 2000 },
      ]),
    ).toEqual([
      { personId: 'b', amountCents: 2000 },
      { personId: 'a', amountCents: 3333 },
      { personId: ME, amountCents: 4667 },
    ]);
  });
  it('titular explícito soma com o resto', () => {
    expect(
      computeSplits(1001, ME, [
        { personId: ME, percent: 50 },
        { personId: 'w', percent: 50 },
      ]),
    ).toEqual([
      { personId: ME, amountCents: 501 },
      { personId: 'w', amountCents: 500 },
    ]);
  });
  it('valores negativos (estorno) preservam o sinal', () => {
    expect(computeSplits(-1001, ME, [{ personId: 'w', percent: 50 }])).toEqual([
      { personId: 'w', amountCents: -500 },
      { personId: ME, amountCents: -501 },
    ]);
  });
  it('rejeita excesso e entradas inválidas', () => {
    expect(() => computeSplits(100, ME, [{ personId: 'a', amountCents: 200 }])).toThrow();
    expect(() => computeSplits(100, ME, [{ personId: 'a', percent: 120 }])).toThrow();
    expect(() => computeSplits(100, ME, [{ personId: 'a' }])).toThrow();
    expect(() => computeSplits(1.5, ME, [])).toThrow();
  });
});

describe('assertSplitsSum', () => {
  it('confere a soma', () => {
    expect(() => assertSplitsSum(100, [{ personId: ME, amountCents: 100 }])).not.toThrow();
    expect(() => assertSplitsSum(100, [{ personId: ME, amountCents: 99 }])).toThrow();
  });
});
