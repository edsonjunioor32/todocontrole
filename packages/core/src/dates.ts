/** Datas são strings `YYYY-MM-DD` no fuso America/Sao_Paulo. */
export type ISODate = string;
export const TIMEZONE = 'America/Sao_Paulo';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

export function isISODate(value: string): boolean {
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const month = Number(m[2]);
  const day = Number(m[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(Number(m[1]), month);
}

export function parseISODate(value: string): DateParts {
  if (!isISODate(value)) throw new RangeError(`Data inválida: ${value}`);
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return { year: y, month: m, day: d };
}

export function formatISODate(year: number, month: number, day: number): ISODate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Normaliza ano/mês (mês pode ser 0 ou 13) e limita o dia ao último dia do mês. */
export function clampDay(year: number, month: number, day: number): ISODate {
  const total = year * 12 + (month - 1);
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return formatISODate(y, m, Math.min(day, daysInMonth(y, m)));
}

/** Soma meses sem deslizar: 31/01 + 1 = 28/02 (ou 29/02). */
export function addMonths(date: ISODate, months: number): ISODate {
  const { year, month, day } = parseISODate(date);
  return clampDay(year, month + months, day);
}

export function addDays(date: ISODate, days: number): ISODate {
  const { year, month, day } = parseISODate(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return formatISODate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function daysBetween(from: ISODate, to: ISODate): number {
  const a = parseISODate(from);
  const b = parseISODate(to);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

export function compareDates(a: ISODate, b: ISODate): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Converte um instante para a data civil em America/Sao_Paulo. */
export function toSaoPauloDate(instant: Date | string): ISODate {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}

export function nextMonthKey(date: ISODate): string {
  return monthKey(addMonths(`${monthKey(date)}-01`, 1));
}
