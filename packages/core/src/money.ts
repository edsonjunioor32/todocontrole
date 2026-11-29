/** Todo valor monetário é um inteiro em centavos. Nenhuma soma em float. */
export type Cents = number;

export function assertCents(value: number): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Valor em centavos inválido: ${value}`);
  }
  return value;
}

export function sumCents(values: readonly number[]): Cents {
  let total = 0;
  for (const v of values) total += assertCents(v);
  return assertCents(total);
}

function intPart(raw: string, thousandsSep: '.' | ',' | null): string | null {
  if (/^\d+$/.test(raw)) return raw;
  if (thousandsSep === null) return null;
  const sep = thousandsSep === '.' ? '\\.' : ',';
  const re = new RegExp(`^\\d{1,3}(${sep}\\d{3})+$`);
  return re.test(raw) ? raw.split(thousandsSep).join('') : null;
}

function build(integer: string | null, decimals: string): Cents | null {
  if (integer === null || !/^\d{0,2}$/.test(decimals)) return null;
  return Number(integer) * 100 + Number(decimals.padEnd(2, '0'));
}

/**
 * Converte texto pt-BR em centavos: "23,90", "1.234,56", "R$ 35", "23.90", "1.234".
 * Retorna null se o texto não for um valor válido.
 */
export function parseMoney(input: string): Cents | null {
  let s = input
    .trim()
    .toLowerCase()
    .replace(/^r\$\s*/, '');
  let sign = 1;
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1).trim();
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let cents: Cents | null;

  if (lastComma >= 0 && lastDot >= 0) {
    const decSep = lastComma > lastDot ? ',' : '.';
    const thouSep = decSep === ',' ? '.' : ',';
    const idx = s.lastIndexOf(decSep);
    const dec = s.slice(idx + 1);
    if (dec.length === 0) return null;
    cents = build(intPart(s.slice(0, idx), thouSep), dec);
  } else if (lastComma >= 0) {
    const parts = s.split(',');
    if (parts.length !== 2 || parts[1] === '') return null;
    cents = build(intPart(parts[0] ?? '', null), parts[1] ?? '');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    const last = parts[parts.length - 1] ?? '';
    if (parts.length === 2 && last.length >= 1 && last.length <= 2) {
      cents = build(intPart(parts[0] ?? '', null), last);
    } else {
      cents = build(intPart(s, '.'), '');
    }
  } else {
    cents = build(s, '');
  }

  if (cents === null || !Number.isSafeInteger(cents)) return null;
  return sign * cents;
}

/** Formata centavos como BRL: 123456 -> "R$ 1.234,56". */
export function formatBRL(cents: Cents): string {
  assertCents(cents);
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100).toString();
  const dec = (abs % 100).toString().padStart(2, '0');
  const grouped = reais.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}R$ ${grouped},${dec}`;
}
