import { describe, expect, it } from 'vitest';
import { assertCents, formatBRL, parseMoney, sumCents } from '../src/money.ts';

describe('parseMoney', () => {
  it.each([
    ['23,90', 2390],
    ['1.234,56', 123456],
    ['R$ 35', 3500],
    ['r$35,5', 3550],
    ['230', 23000],
    ['23.90', 2390],
    ['1.234', 123400],
    ['1.234.567,89', 123456789],
    ['0,01', 1],
    ['-5', -500],
    ['  12,3 ', 1230],
    ['1,234.56', 123456],
  ])('%s -> %i', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each(['', 'abc', '1,2,3', '12,345', 'R$', '1..2'])('rejeita "%s"', (input) => {
    expect(parseMoney(input)).toBeNull();
  });
});

describe('formatBRL', () => {
  it('formata com milhar e centavos', () => {
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(1)).toBe('R$ 0,01');
    expect(formatBRL(0)).toBe('R$ 0,00');
    expect(formatBRL(100000000)).toBe('R$ 1.000.000,00');
  });
  it('formata negativos', () => {
    expect(formatBRL(-500)).toBe('-R$ 5,00');
  });
  it('rejeita não inteiros', () => {
    expect(() => formatBRL(1.5)).toThrow();
  });
});

describe('assertCents e sumCents', () => {
  it('aceita só inteiros seguros', () => {
    expect(assertCents(10)).toBe(10);
    expect(() => assertCents(0.1)).toThrow();
    expect(() => assertCents(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });
  it('soma em inteiros', () => {
    expect(sumCents([10, 20, -5])).toBe(25);
    expect(sumCents([])).toBe(0);
    expect(() => sumCents([1, 0.5])).toThrow();
  });
});
