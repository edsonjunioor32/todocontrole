import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  clampDay,
  compareDates,
  daysBetween,
  daysInMonth,
  isISODate,
  monthKey,
  nextMonthKey,
  parseISODate,
  toSaoPauloDate,
} from '../src/dates.ts';

describe('dates', () => {
  it('valida datas ISO', () => {
    expect(isISODate('2026-02-28')).toBe(true);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('2026-2-3')).toBe(false);
    expect(() => parseISODate('2026-13-01')).toThrow();
  });

  it('dias no mês incluindo bissexto', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('addMonths não desliza', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-01-10', -13)).toBe('2024-12-10');
  });

  it('addDays e daysBetween', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(daysBetween('2026-01-01', '2026-03-01')).toBe(59);
  });

  it('clampDay usa o último dia do mês', () => {
    expect(clampDay(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDay(2026, 4, 31)).toBe('2026-04-30');
    expect(clampDay(2026, 13, 5)).toBe('2027-01-05');
    expect(clampDay(2026, 0, 5)).toBe('2025-12-05');
  });

  it('compra às 23h em Brasília fica no mesmo dia', () => {
    expect(toSaoPauloDate(new Date('2026-11-29T02:00:00Z'))).toBe('2026-11-28');
    expect(toSaoPauloDate('2026-11-28T23:30:00-03:00')).toBe('2026-11-28');
    expect(toSaoPauloDate(new Date('2026-11-29T03:00:00Z'))).toBe('2026-11-29');
  });

  it('monthKey, nextMonthKey e compareDates', () => {
    expect(monthKey('2026-11-28')).toBe('2026-11');
    expect(nextMonthKey('2026-12-31')).toBe('2027-01');
    expect(compareDates('2026-01-01', '2026-01-02')).toBe(-1);
    expect(compareDates('2026-01-02', '2026-01-02')).toBe(0);
    expect(compareDates('2026-01-03', '2026-01-02')).toBe(1);
  });
});
