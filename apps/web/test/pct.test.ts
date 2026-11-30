import { describe, expect, it } from 'vitest';
import { pct } from '../src/lib/format.ts';

describe('pct', () => {
  it('limita entre 0 e 100 e protege base zero/negativa/inválida', () => {
    expect(pct(50, 200)).toBe(25);
    expect(pct(300, 200)).toBe(100);
    expect(pct(-10, 200)).toBe(0);
    expect(pct(10, 0)).toBe(0);
    expect(pct(10, -5)).toBe(0);
    expect(pct(Number.NaN, 10)).toBe(0);
  });
});
