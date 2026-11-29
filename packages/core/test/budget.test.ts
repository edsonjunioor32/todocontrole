import { describe, expect, it } from 'vitest';
import { budgetAlertToSend, budgetStatus, categoryWithDescendants } from '../src/budget.ts';

describe('budgetStatus', () => {
  it('calcula percentual e nível', () => {
    expect(budgetStatus(10000, 5000)).toEqual({
      limitCents: 10000,
      spentCents: 5000,
      remainingCents: 5000,
      percent: 50,
      level: 'ok',
    });
    expect(budgetStatus(10000, 8000).level).toBe('warning');
    expect(budgetStatus(10000, 12345)).toMatchObject({
      level: 'exceeded',
      remainingCents: -2345,
      percent: 123.45,
    });
    expect(budgetStatus(0, 100)).toMatchObject({ percent: 100, level: 'exceeded' });
    expect(budgetStatus(0, 0)).toMatchObject({ percent: 0, level: 'ok' });
  });
});

describe('budgetAlertToSend', () => {
  it('avisa somente ao cruzar 80% ou 100%, uma vez por nível', () => {
    expect(budgetAlertToSend('ok', [])).toBeNull();
    expect(budgetAlertToSend('warning', [])).toBe('warning');
    expect(budgetAlertToSend('warning', ['warning'])).toBeNull();
    expect(budgetAlertToSend('exceeded', ['warning'])).toBe('exceeded');
    expect(budgetAlertToSend('exceeded', ['exceeded'])).toBeNull();
  });
});

describe('categoryWithDescendants', () => {
  it('inclui filhas e netas, sem loop', () => {
    const cats = [
      { id: 'a', parentId: null },
      { id: 'b', parentId: 'a' },
      { id: 'c', parentId: 'b' },
      { id: 'd', parentId: null },
      { id: 'x', parentId: 'y' },
      { id: 'y', parentId: 'x' },
    ];
    expect(categoryWithDescendants('a', cats).sort()).toEqual(['a', 'b', 'c']);
    expect(categoryWithDescendants('x', cats).sort()).toEqual(['x', 'y']);
  });
});
