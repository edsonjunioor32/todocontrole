import { describe, expect, it } from 'vitest';
import { levenshtein, normalizeAlias, resolveAlias } from '../src/aliases.ts';

describe('normalizeAlias', () => {
  it('remove acento, pontuação e caixa', () => {
    expect(normalizeAlias('  Itaú  Personnalité! ')).toBe('itau personnalite');
    expect(normalizeAlias('MÃE')).toBe('mae');
  });
});

describe('levenshtein', () => {
  it('calcula distância', () => {
    expect(levenshtein('nubank', 'nubnk')).toBe(1);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('abc', 'abc')).toBe(0);
  });
});

const cards = [
  { entityId: 'nu', alias: 'nubank' },
  { entityId: 'nu', alias: 'roxinho' },
  { entityId: 'xp', alias: 'xp' },
  { entityId: 'itau-click', alias: 'itau click' },
  { entityId: 'itau-black', alias: 'itau black' },
  { entityId: 'c6a', alias: 'c6' },
  { entityId: 'c6b', alias: 'c6' },
];

describe('resolveAlias', () => {
  it('match exato normalizado', () => {
    expect(resolveAlias('Roxinho', cards)).toEqual({ status: 'match', entityId: 'nu', score: 1 });
  });
  it('fuzzy com erro de digitação', () => {
    expect(resolveAlias('nubnk', cards)).toMatchObject({ status: 'match', entityId: 'nu' });
  });
  it('apelido ambíguo entre dois cartões', () => {
    expect(resolveAlias('itau', cards)).toEqual({
      status: 'ambiguous',
      options: ['itau-click', 'itau-black'],
    });
    expect(resolveAlias('c6', cards)).toEqual({ status: 'ambiguous', options: ['c6a', 'c6b'] });
  });
  it('nenhum candidato', () => {
    expect(resolveAlias('bradesco', cards)).toEqual({ status: 'none' });
    expect(resolveAlias('', cards)).toEqual({ status: 'none' });
  });
  it('fuzzy com vencedor claro', () => {
    expect(resolveAlias('itau blac', cards)).toMatchObject({
      status: 'match',
      entityId: 'itau-black',
    });
  });
});
