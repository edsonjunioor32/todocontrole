import { normalizeAlias } from './aliases.ts';
import { addDays, isISODate, formatISODate, type ISODate } from './dates.ts';
import { parseMoney } from './money.ts';
import type { Extraction } from './schemas.ts';

export interface ParserContext {
  paymentAliases?: readonly { alias: string; kind: 'card' | 'account' }[];
  personAliases?: readonly string[];
}

const DEFAULT_BANKS = [
  'nubank',
  'nu',
  'itau',
  'xp',
  'inter',
  'c6',
  'bradesco',
  'santander',
  'caixa',
  'bb',
  'picpay',
  'mercado pago',
  'next',
  'neon',
  'pan',
  'original',
  'sicredi',
  'sicoob',
  'btg',
  'will',
  'porto',
  'carrefour',
  'pix',
  'dinheiro',
  'carteira',
];
const DEFAULT_PEOPLE = [
  'esposa',
  'mulher',
  'marido',
  'mae',
  'pai',
  'irmao',
  'irma',
  'filho',
  'filha',
  'namorada',
  'namorado',
  'sogra',
  'sogro',
];
const INCOME_WORDS = new Set(['salario', 'recebi', 'receita', 'rendimento', 'freela', 'reembolso']);
const FILLER = new Set([
  'em',
  'no',
  'na',
  'de',
  'do',
  'da',
  'com',
  'pra',
  'para',
  'pelo',
  'pela',
  'dia',
  'o',
  'a',
  'e',
]);
const PAY_PREP = new Set(['no', 'na', 'pelo', 'pela', 'via']);
const PERSON_PREP = new Set(['pra', 'para', 'da', 'do', 'de', 'com']);

interface Tok {
  raw: string;
  n: string;
  used: boolean;
}

function tokenNorm(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%$.,/]/g, '');
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function detectQuery(norm: string): Extraction['intent'] | null {
  if (/^(muda|mude|altera|troca|corrige)\b/.test(norm)) return 'edit_last';
  if (/^(apaga|apague|exclui|exclua|remove|deleta)\b/.test(norm)) return 'delete_transaction';
  const isQuestion = /^(quanto|quanta|qual|quais|como|o que|cade)\b/.test(norm);
  if (!isQuestion) return null;
  if (/\b(deve|devendo|devem|receber)\b/.test(norm)) return 'query_receivables';
  if (/\bproximo mes\b/.test(norm)) return 'query_next_month';
  if (/\bfatura\b/.test(norm)) return 'query_invoice';
  if (/\bsaldo\b/.test(norm)) return 'query_balance';
  if (/\borcamento\b/.test(norm)) return 'query_budget';
  if (/\b(gastei|gasto|gastos)\b/.test(norm)) return 'query_month_spend';
  return 'unknown';
}

function base(intent: Extraction['intent'], today: ISODate): Extraction {
  return {
    intent,
    type: null,
    description: null,
    amount_cents: null,
    date: today,
    payment: null,
    installments: 1,
    category_hint: null,
    split: [],
    missing: [],
  };
}

function parseDateToken(tok: string, today: ISODate): ISODate | null {
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(tok);
  if (!m) return null;
  const year = m[3]
    ? m[3].length === 2
      ? 2000 + Number(m[3])
      : Number(m[3])
    : Number(today.slice(0, 4));
  const iso = formatISODate(year, Number(m[2]), Number(m[1]));
  return isISODate(iso) ? iso : today;
}

/** Parser determinístico pt-BR: plano B quando não há IA ou ela falha. */
export function parseMessage(text: string, today: ISODate, ctx: ParserContext = {}): Extraction {
  const norm = normalizeAlias(text);
  if (!norm) return base('unknown', today);
  const query = detectQuery(norm);
  if (query) return base(query, today);

  const payAliases = new Map<string, 'card' | 'account' | 'unknown'>();
  for (const b of DEFAULT_BANKS) payAliases.set(b, 'unknown');
  for (const p of ctx.paymentAliases ?? []) payAliases.set(normalizeAlias(p.alias), p.kind);
  const people = new Set([...DEFAULT_PEOPLE, ...(ctx.personAliases ?? []).map(normalizeAlias)]);

  const toks: Tok[] = text
    .trim()
    .split(/\s+/)
    .map((raw) => ({ raw: raw.replace(/[?!;:]+$/g, ''), n: tokenNorm(raw), used: false }))
    .filter((t) => t.n.length > 0);

  const r = base('create_transaction', today);
  const at = (i: number): Tok | undefined => toks[i];
  const prevIs = (i: number, set: Set<string>): boolean => {
    const p = at(i - 1);
    return p !== undefined && !p.used && set.has(p.n);
  };
  const consumePrev = (i: number, set: Set<string>): void => {
    if (prevIs(i, set)) (at(i - 1) as Tok).used = true;
  };
  const personAt = (i: number): string | null => {
    let j = i;
    const t = at(j);
    if (t && PERSON_PREP.has(t.n)) j++;
    const art = at(j);
    if (art && (art.n === 'a' || art.n === 'o' || art.n === 'minha' || art.n === 'meu')) j++;
    const p = at(j);
    if (p && !p.used && people.has(p.n)) {
      for (let k = i; k <= j; k++) (at(k) as Tok).used = true;
      return p.n;
    }
    return null;
  };

  toks.forEach((t, i) => {
    if (t.used) return;
    // datas
    if (t.n === 'hoje' || t.n === 'ontem' || t.n === 'anteontem') {
      r.date = addDays(today, t.n === 'hoje' ? 0 : t.n === 'ontem' ? -1 : -2);
      t.used = true;
      return;
    }
    const d = parseDateToken(t.n, today);
    if (d) {
      r.date = d;
      t.used = true;
      consumePrev(i, new Set(['dia', 'em']));
      return;
    }
    // parcelas
    const inst = /^(\d{1,3})x$/.exec(t.n);
    if (inst) {
      r.installments = Math.max(1, Number(inst[1]));
      t.used = true;
      consumePrev(i, new Set(['em']));
      return;
    }
    // percentual + pessoa
    const pct = /^(\d{1,3}(?:[.,]\d+)?)%$/.exec(t.n);
    if (pct) {
      const person = personAt(i + 1);
      if (person) {
        t.used = true;
        r.split.push({
          person_hint: person,
          percent: Number((pct[1] as string).replace(',', '.')),
        });
      }
      return;
    }
    // metade / dividido com
    if (t.n === 'metade' || t.n === 'dividido' || t.n === 'divide' || t.n === 'dividi') {
      const person = personAt(i + 1);
      if (person) {
        t.used = true;
        r.split.push({ person_hint: person, percent: 50 });
      }
      return;
    }
    // pra/para pessoa (100%)
    if (t.n === 'pra' || t.n === 'para') {
      const person = personAt(i);
      if (person) r.split.push({ person_hint: person, percent: 100 });
      return;
    }
  });

  // pagamento: tenta 2 palavras e depois 1
  for (let i = 0; i < toks.length && !r.payment; i++) {
    for (const len of [2, 1]) {
      const slice = toks.slice(i, i + len);
      if (slice.length < len || slice.some((s) => s.used)) continue;
      const key = slice.map((s) => s.n).join(' ');
      const kind = payAliases.get(key);
      if (kind === undefined) continue;
      // a primeira palavra costuma ser a descrição ("mercado 230 ...")
      if (i === 0 && toks.length > len) continue;
      slice.forEach((s) => (s.used = true));
      consumePrev(i, PAY_PREP);
      r.payment = { kind, hint: key };
      break;
    }
  }

  // valor
  let amountIdx = -1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i] as Tok;
    if (t.used) continue;
    if (t.n === 'r$') {
      t.used = true;
      continue;
    }
    const v = parseMoney(t.n);
    if (v !== null && v > 0) {
      r.amount_cents = v;
      t.used = true;
      amountIdx = i;
      break;
    }
  }

  if (r.amount_cents === null && r.payment === null) return base('unknown', today);

  const words = (from: number, to: number) =>
    toks.slice(from, to).filter((t) => !t.used && !FILLER.has(t.n) && t.raw.length > 0);
  let descToks = amountIdx > 0 ? words(0, amountIdx) : [];
  if (descToks.length === 0) descToks = words(amountIdx + 1, toks.length);
  const description = descToks.map((t) => t.raw.replace(/[.,]+$/, '')).join(' ');

  r.description = description ? capitalize(description) : null;
  r.category_hint = description ? normalizeAlias(description) : null;
  r.type = toks.some((t) => INCOME_WORDS.has(t.n)) ? 'income' : 'expense';
  if (r.amount_cents === null) r.missing.push('amount_cents');
  if (r.payment === null) r.missing.push('payment');
  return r;
}
