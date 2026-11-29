import { describe, expect, it } from 'vitest';
import {
  occurrencesBetween,
  parseRecurrenceRule,
  RecurrenceRuleSchema,
} from '../src/recurrence.ts';

describe('occurrencesBetween', () => {
  it('mensal limita o dia ao fim do mês', () => {
    const rule = { freq: 'monthly', day: 31 } as const;
    expect(occurrencesBetween(rule, { start: '2026-01-01' }, '2026-01-01', '2026-04-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });
  it('respeita início e fim da recorrência', () => {
    const rule = { freq: 'monthly', day: 10 } as const;
    expect(
      occurrencesBetween(
        rule,
        { start: '2026-02-15', end: '2026-04-10' },
        '2026-01-01',
        '2026-12-31',
      ),
    ).toEqual(['2026-03-10', '2026-04-10']);
  });
  it('semanal usa dia da semana (0=domingo)', () => {
    const rule = { freq: 'weekly', day: 1 } as const;
    expect(occurrencesBetween(rule, { start: '2026-01-01' }, '2026-11-01', '2026-11-20')).toEqual([
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
    ]);
  });
  it('anual usa mês e dia (29/02 vira 28/02)', () => {
    const rule = { freq: 'yearly', day: 29, month: 2 } as const;
    expect(occurrencesBetween(rule, { start: '2024-01-01' }, '2024-01-01', '2026-12-31')).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
    ]);
  });
  it('intervalo vazio ou invertido não gera nada', () => {
    const rule = { freq: 'monthly', day: 5 } as const;
    expect(occurrencesBetween(rule, { start: '2026-01-01' }, '2026-03-10', '2026-03-01')).toEqual(
      [],
    );
  });
});

describe('RecurrenceRuleSchema', () => {
  it('valida regras', () => {
    expect(RecurrenceRuleSchema.safeParse({ freq: 'weekly', day: 7 }).success).toBe(false);
    expect(RecurrenceRuleSchema.safeParse({ freq: 'yearly', day: 3 }).success).toBe(false);
    expect(RecurrenceRuleSchema.safeParse({ freq: 'monthly', day: 0 }).success).toBe(false);
    expect(RecurrenceRuleSchema.safeParse({ freq: 'monthly', day: 31 }).success).toBe(true);
  });
  it('parseRecurrenceRule lê JSON e rejeita lixo', () => {
    expect(parseRecurrenceRule('{"freq":"monthly","day":5}')).toEqual({ freq: 'monthly', day: 5 });
    expect(parseRecurrenceRule('nada')).toBeNull();
    expect(parseRecurrenceRule('{"freq":"daily"}')).toBeNull();
  });
});
