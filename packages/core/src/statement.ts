import { normalizeAlias } from './aliases.ts';
import { formatISODate, isISODate, type ISODate } from './dates.ts';
import { parseMoney, type Cents } from './money.ts';

/** Linha de extrato: valor com sinal (negativo = saída/débito). */
export interface StatementRow {
  date: ISODate;
  amountCents: Cents;
  description: string;
  fitId?: string;
}

export interface StatementParseResult {
  rows: StatementRow[];
  errors: string[];
}

export type StatementFormat = 'ofx' | 'csv';

export function detectStatementFormat(text: string): StatementFormat {
  return /<OFX>|OFXHEADER|<STMTTRN>/i.test(text) ? 'ofx' : 'csv';
}

export function parseStatement(text: string, format?: StatementFormat): StatementParseResult {
  return (format ?? detectStatementFormat(text)) === 'ofx'
    ? parseOFX(text)
    : parseCSVStatement(text);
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

export function normalizeDescription(text: string): string {
  return normalizeAlias(text);
}

/** Chave de deduplicação: data + valor + descrição normalizada. */
export function statementDedupeKey(
  row: Pick<StatementRow, 'date' | 'amountCents' | 'description'>,
) {
  return `${row.date}|${row.amountCents}|${normalizeDescription(row.description)}`;
}
