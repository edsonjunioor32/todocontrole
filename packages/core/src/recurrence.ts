import { z } from 'zod';
import { addDays, clampDay, parseISODate, type ISODate } from './dates.ts';

export const RecurrenceRuleSchema = z.discriminatedUnion('freq', [
  z.object({ freq: z.literal('monthly'), day: z.number().int().min(1).max(31) }),
  /** day: 0 = domingo … 6 = sábado */
  z.object({ freq: z.literal('weekly'), day: z.number().int().min(0).max(6) }),
  z.object({
    freq: z.literal('yearly'),
    day: z.number().int().min(1).max(31),
    month: z.number().int().min(1).max(12),
  }),
]);
export type RecurrenceRule = z.infer<typeof RecurrenceRuleSchema>;

export function parseRecurrenceRule(json: string): RecurrenceRule | null {
  try {
    const r = RecurrenceRuleSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

function weekday(date: ISODate): number {
  const { year, month, day } = parseISODate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Datas de ocorrência dentro de [from, to], respeitando início/fim da recorrência. */
export function occurrencesBetween(
  rule: RecurrenceRule,
  bounds: { start: ISODate; end?: ISODate | null },
  from: ISODate,
  to: ISODate,
): ISODate[] {
  const lo = from > bounds.start ? from : bounds.start;
  const hi = bounds.end && bounds.end < to ? bounds.end : to;
  if (lo > hi) return [];
  const out: ISODate[] = [];
  if (rule.freq === 'weekly') {
    let d = addDays(lo, (rule.day - weekday(lo) + 7) % 7);
    for (; d <= hi; d = addDays(d, 7)) out.push(d);
    return out;
  }
  const start = parseISODate(lo);
  const endYear = parseISODate(hi).year;
  if (rule.freq === 'yearly') {
    for (let y = start.year; y <= endYear; y++) {
      const d = clampDay(y, rule.month, rule.day);
      if (d >= lo && d <= hi) out.push(d);
    }
    return out;
  }
  for (let m = start.year * 12 + start.month - 1; ; m++) {
    const d = clampDay(Math.floor(m / 12), (m % 12) + 1, rule.day);
    if (d > hi) break;
    if (d >= lo) out.push(d);
  }
  return out;
}
