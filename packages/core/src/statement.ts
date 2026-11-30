import { normalizeAlias } from './aliases.ts';
import { formatISODate, isISODate, parseISODate, type ISODate } from './dates.ts';
import { parseMoney, type Cents } from './money.ts';

/** Linha de extrato: valor com sinal (negativo = saída/débito). */
export interface StatementRow {
  date: ISODate;
  amountCents: Cents;
  description: string;
  fitId?: string;
  /** Metadados preservados quando a origem informa uma parcela já faturada. */
  installmentNumber?: number;
  installmentCount?: number;
}

export interface StatementParseResult {
  rows: StatementRow[];
  errors: string[];
  /** Metadados disponíveis em documentos de fatura, como Ourocard. */
  referenceMonth?: string;
  expectedTotalCents?: Cents;
  ignoredRows?: number;
  /** Ourocard: saldo da fatura anterior, quando impresso no PDF. */
  previousBalanceCents?: Cents;
  /** Ourocard: soma (com sinal) dos pagamentos ignorados. */
  paymentsCents?: Cents;
}

export type ParsedStatement = StatementParseResult & { format: StatementFormat };

export type StatementFormat = 'ofx' | 'csv' | 'ourocard';

export function detectStatementFormat(text: string): StatementFormat {
  if (/Ourocard|Lançamentos nesta fatura|Compras parceladas/i.test(text)) return 'ourocard';
  return /<OFX>|OFXHEADER|<STMTTRN>/i.test(text) ? 'ofx' : 'csv';
}

export function parseStatement(text: string, format?: StatementFormat): ParsedStatement {
  const selected = format ?? detectStatementFormat(text);
  const result =
    selected === 'ofx'
      ? parseOFX(text)
      : selected === 'ourocard'
        ? parseOurocardStatement(text)
        : parseCSVStatement(text);
  return { ...result, format: selected };
}

export interface OurocardTotalCheck {
  expectedTotalCents: Cents | null;
  calculatedTotalCents: Cents | null;
  /** false quando faltam total ou saldo anterior no PDF. */
  verifiable: boolean;
  /** null quando não verificável. */
  matches: boolean | null;
}

/**
 * Confere "Total da Fatura" = saldo anterior + pagamentos (negativos) +
 * lançamentos. Sem total ou saldo anterior extraídos, a conferência é
 * marcada como não verificável em vez de divergente.
 */
export function verifyOurocardTotal(
  parsed: Pick<
    StatementParseResult,
    'rows' | 'expectedTotalCents' | 'previousBalanceCents' | 'paymentsCents'
  >,
  rows: Pick<StatementRow, 'amountCents'>[] = parsed.rows,
): OurocardTotalCheck {
  const expected = parsed.expectedTotalCents ?? null;
  if (expected === null || parsed.previousBalanceCents === undefined)
    return {
      expectedTotalCents: expected,
      calculatedTotalCents: null,
      verifiable: false,
      matches: null,
    };
  const calculated =
    parsed.previousBalanceCents +
    (parsed.paymentsCents ?? 0) +
    rows.reduce((total, row) => total + row.amountCents, 0);
  return {
    expectedTotalCents: expected,
    calculatedTotalCents: calculated,
    verifiable: true,
    matches: calculated === expected,
  };
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m);

/** Valor de uma tag OFX, funciona em SGML (sem fechamento) e XML. */
function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block);
  const v = m?.[1]?.trim();
  return v ? decode(v) : null;
}

function ofxDate(raw: string | null): ISODate | null {
  const m = raw ? /^(\d{4})(\d{2})(\d{2})/.exec(raw) : null;
  if (!m) return null;
  const d = formatISODate(Number(m[1]), Number(m[2]), Number(m[3]));
  return isISODate(d) ? d : null;
}

/** OFX/QFX (SGML 1.x ou XML 2.x), extrato de conta ou de cartão. */
export function parseOFX(text: string): StatementParseResult {
  const rows: StatementRow[] = [];
  const errors: string[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  blocks.forEach((raw, i) => {
    const block = raw.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0] ?? '';
    const date = ofxDate(tag(block, 'DTPOSTED'));
    const amountRaw = tag(block, 'TRNAMT');
    const amount = amountRaw ? parseMoney(amountRaw) : null;
    if (!date || amount === null) {
      errors.push(`transação ${i + 1}: data ou valor inválido`);
      return;
    }
    const fitId = tag(block, 'FITID');
    rows.push({
      date,
      amountCents: amount,
      description: tag(block, 'MEMO') ?? tag(block, 'NAME') ?? 'Lançamento importado',
      ...(fitId ? { fitId } : {}),
    });
  });
  return { rows, errors };
}

function splitCSVLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function csvDate(raw: string): ISODate | null {
  if (isISODate(raw)) return raw;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(raw);
  if (!m) return null;
  const year = m[3]?.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = formatISODate(year, Number(m[2]), Number(m[1]));
  return isISODate(d) ? d : null;
}

const HEADERS = {
  date: ['data', 'date', 'data lancamento', 'data da compra', 'dt'],
  description: ['descricao', 'description', 'historico', 'lancamento', 'estabelecimento', 'memo'],
  amount: ['valor', 'amount', 'valor r', 'quantia'],
  debit: ['debito', 'debit', 'saida'],
  credit: ['credito', 'credit', 'entrada'],
};

/** CSV com `;` ou `,`, cabeçalho em pt-BR/inglês e valores no formato brasileiro. */
export function parseCSVStatement(text: string): StatementParseResult {
  const lines = text
    .replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows: [], errors: ['arquivo vazio'] };
  const header = lines[0] as string;
  const sep = (header.match(/;/g)?.length ?? 0) >= (header.match(/,/g)?.length ?? 0) ? ';' : ',';
  const cols = splitCSVLine(header, sep).map(normalizeAlias);
  const find = (names: string[]) => cols.findIndex((c) => names.includes(c));
  const idx = {
    date: find(HEADERS.date),
    description: find(HEADERS.description),
    amount: find(HEADERS.amount),
    debit: find(HEADERS.debit),
    credit: find(HEADERS.credit),
  };
  if (idx.date < 0 || (idx.amount < 0 && idx.debit < 0 && idx.credit < 0)) {
    return { rows: [], errors: ['cabeçalho não reconhecido (precisa de data e valor)'] };
  }
  const rows: StatementRow[] = [];
  const errors: string[] = [];
  lines.slice(1).forEach((line, i) => {
    const v = splitCSVLine(line, sep);
    const at = (k: number) => (k >= 0 ? (v[k] ?? '') : '');
    const date = csvDate(at(idx.date));
    let amount: Cents | null = null;
    if (idx.amount >= 0 && at(idx.amount)) amount = parseMoney(at(idx.amount));
    else if (at(idx.debit)) amount = -Math.abs(parseMoney(at(idx.debit)) ?? NaN);
    else if (at(idx.credit)) amount = Math.abs(parseMoney(at(idx.credit)) ?? NaN);
    if (!date || amount === null || Number.isNaN(amount)) {
      errors.push(`linha ${i + 2}: data ou valor inválido`);
      return;
    }
    rows.push({
      date,
      amountCents: amount,
      description: at(idx.description) || 'Lançamento importado',
    });
  });
  return { rows, errors };
}

const BR_DATE_RE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/;
const PARCEL_RE = /\bPARC\s*(\d{1,3})\s*\/\s*(\d{1,3})\b/i;

function monthIndex(year: number, month: number, day: number) {
  return year * 12 + (month - 1) + day / 32;
}

/**
 * A fatura lista compras sem ano. Para parcelas "n/m", a compra ocorreu
 * cerca de (n-1) meses antes do fechamento; escolhe-se o ano que deixa a
 * data mais próxima dessa estimativa sem ultrapassar o fechamento.
 */
export function dateFromOurocard(
  raw: string,
  closingDate: ISODate,
  installmentNumber = 1,
): ISODate | null {
  const m = BR_DATE_RE.exec(raw.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (m[3]) {
    const explicit = formatISODate(Number(m[3]), month, day);
    return isISODate(explicit) ? explicit : null;
  }
  const closing = parseISODate(closingDate);
  const target =
    monthIndex(closing.year, closing.month, closing.day) - Math.max(0, installmentNumber - 1);
  let best: ISODate | null = null;
  let bestDistance = Infinity;
  for (let year = Math.floor(target / 12) - 1; year <= closing.year; year += 1) {
    const candidate = formatISODate(year, month, day);
    if (!isISODate(candidate) || candidate > closingDate) continue;
    const distance = Math.abs(monthIndex(year, month, day) - target);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function parseDocumentDate(raw: string): ISODate | null {
  const parts = raw.split('/').map(Number) as [number, number, number];
  const iso = formatISODate(parts[2], parts[1], parts[0]);
  return isISODate(iso) ? iso : null;
}

function findDocumentDateAfterLabel(lines: string[], label: string): ISODate | null {
  const source = lines.join(' ');
  const lowerSource = source.toLocaleLowerCase();
  const lowerLabel = label.toLocaleLowerCase();
  const fullDate = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/g;
  let offset = 0;
  while (true) {
    const labelIndex = lowerSource.indexOf(lowerLabel, offset);
    if (labelIndex < 0) return null;
    const start = labelIndex + label.length;
    const window = source.slice(start, start + 512);
    fullDate.lastIndex = 0;
    let dateMatch: RegExpExecArray | null;
    while ((dateMatch = fullDate.exec(window))) {
      const beforeDate = window.slice(0, dateMatch.index);
      if (/fatura\s+fechada\s+em(?:\s+[^0-9]*)?$/i.test(beforeDate)) continue;
      const date = parseDocumentDate(dateMatch[1] as string);
      if (date) return date;
    }
    offset = start;
  }
}

function descriptionWithoutParcel(description: string): string {
  return description
    .replace(PARCEL_RE, ' ')
    .replace(/\s+\*\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Lê o texto extraído de uma fatura Ourocard Visa.
 *
 * A fatura não deve ser tratada como extrato bancário: saldo anterior e
 * pagamentos são ignorados, enquanto compras, créditos e parcelas da fatura
 * atual são preservados. O mês de referência é o mês do vencimento.
 */
export function parseOurocardStatement(text: string): StatementParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const source = lines.join(' ');
  const closingDate = findDocumentDateAfterLabel(lines, 'Fatura fechada em');
  const dueDate = findDocumentDateAfterLabel(lines, 'Vencimento');
  const referenceMonth = dueDate?.slice(0, 7);
  const totalMatch = /Total da Fatura\s+R\$\s*(-?[\d.]+,\d{2})/i.exec(source);
  const expectedTotalCents = totalMatch ? parseMoney(totalMatch[1] as string) : null;
  const previousMatch = /Saldo (?:da )?fatura anterior\s+R\$\s*(-?[\d.]+,\d{2})/i.exec(source);
  const previousBalanceCents = previousMatch ? parseMoney(previousMatch[1] as string) : null;
  let paymentsCents = 0;
  const errors: string[] = [];
  const rows: StatementRow[] = [];
  let ignoredRows = 0;

  if (!closingDate) errors.push('fatura Ourocard sem data de fechamento reconhecível');
  if (!referenceMonth) errors.push('fatura Ourocard sem vencimento reconhecível');
  if (!closingDate) return { rows, errors, ...(ignoredRows ? { ignoredRows } : {}) };

  let inEntries = false;
  for (const line of lines) {
    if (/Lançamentos nesta fatura/i.test(line)) {
      inEntries = true;
      continue;
    }
    if (!inEntries || /Página \d+\/\d+/i.test(line)) continue;

    const rowMatch = /^(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s+(.+?)\s+R\$\s*(-?[\d.]+,\d{2})$/i.exec(
      line,
    );
    if (!rowMatch) continue;
    const rawDescription = (rowMatch[2] as string)
      .replace(/\s+BR\s*$/i, '')
      .replace(/\s+BR\s+/i, ' ')
      .trim();
    // O pagamento do saldo anterior é um movimento da fatura anterior, não
    // uma despesa nova do cartão. O crédito automático, por outro lado, reduz
    // a fatura atual e deve permanecer como refund.
    const amountCents = parseMoney(rowMatch[3] as string);
    if (/^(PGTO|PAGAMENTO|PAGTO)\b/i.test(rawDescription) && amountCents !== null) {
      ignoredRows += 1;
      paymentsCents += amountCents;
      continue;
    }

    const parcel = PARCEL_RE.exec(rawDescription);
    const date = dateFromOurocard(
      rowMatch[1] as string,
      closingDate,
      parcel ? Number(parcel[1]) : 1,
    );
    if (!date || amountCents === null) {
      errors.push(`linha Ourocard inválida: ${line}`);
      continue;
    }
    const description = descriptionWithoutParcel(rawDescription) || rawDescription;
    rows.push({
      date,
      amountCents,
      description,
      ...(parcel
        ? { installmentNumber: Number(parcel[1]), installmentCount: Number(parcel[2]) }
        : {}),
    });
  }

  if (rows.length === 0) errors.push('nenhum lançamento Ourocard reconhecido');
  return {
    rows,
    errors,
    ...(referenceMonth ? { referenceMonth } : {}),
    ...(expectedTotalCents !== null ? { expectedTotalCents } : {}),
    ...(ignoredRows ? { ignoredRows, paymentsCents } : {}),
    ...(previousBalanceCents !== null ? { previousBalanceCents } : {}),
  };
}

export function normalizeDescription(text: string): string {
  return normalizeAlias(text);
}

/** Chave de deduplicação: data + valor + descrição normalizada. */
export function statementDedupeKey(
  row: Pick<StatementRow, 'date' | 'amountCents' | 'description'>,
) {
  return `${row.date}|${row.amountCents}|${normalizeDescription(row.description)}`;
}
