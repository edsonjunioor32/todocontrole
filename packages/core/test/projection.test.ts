import { describe, expect, it } from 'vitest';
import { projectMonth } from '../src/projection.ts';

describe('projectMonth', () => {
  it('soma itens do mês separando a parte do titular', () => {
    const r = projectMonth({
      month: '2026-12',
      selfId: 'me',
      items: [
        {
          dueDate: '2026-12-10',
          splits: [
            { personId: 'me', amountCents: 11500 },
            { personId: 'w', amountCents: 11500 },
          ],
        },
        { dueDate: '2026-12-10', splits: [{ personId: 'mae', amountCents: 20000 }] },
        { dueDate: '2026-12-15', splits: [{ personId: 'me', amountCents: 15000 }] },
        { dueDate: '2027-01-10', splits: [{ personId: 'me', amountCents: 99999 }] },
        { dueDate: '2026-12-10', splits: [{ personId: 'w', amountCents: -1000 }] },
      ],
    });
    expect(r).toEqual({
      month: '2026-12',
      totalCents: 57000,
      ownerCents: 26500,
      receivableCents: 30500,
    });
  });
  it('mês vazio', () => {
    expect(projectMonth({ month: '2026-12', selfId: 'me', items: [] })).toEqual({
      month: '2026-12',
      totalCents: 0,
      ownerCents: 0,
      receivableCents: 0,
    });
  });
});
