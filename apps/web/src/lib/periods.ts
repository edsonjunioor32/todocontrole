export type PeriodPreset = 'month' | '3m' | '6m' | '12m' | 'custom';

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  month: 'Mês atual',
  '3m': 'Últimos 3 meses',
  '6m': 'Últimos 6 meses',
  '12m': 'Últimos 12 meses',
  custom: 'Personalizado',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** Último dia do mês "YYYY-MM". */
export function endOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

/** Soma meses a "YYYY-MM". */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function monthRange(month: string) {
  return { from: `${month}-01`, to: endOfMonth(month) };
}

/** Intervalo [from, to] de um preset, incluindo o mês de `today`. */
export function presetRange(preset: Exclude<PeriodPreset, 'custom'>, today: string) {
  const month = today.slice(0, 7);
  const back = { month: 0, '3m': 2, '6m': 5, '12m': 11 }[preset];
  return { from: `${shiftMonth(month, -back)}-01`, to: endOfMonth(month) };
}
