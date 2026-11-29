/**
 * Identidade visual de instituições e bandeiras.
 *
 * O app antigo carregava logotipos de https://logo.debounce.com/{domínio}. Esse serviço
 * redistribui marcas registradas de terceiros sem licença explícita de uso e revela a um
 * terceiro, a cada render, quais bancos o usuário tem. Por isso aqui usamos apenas um
 * mapeamento local nome -> monograma + cor (cores aproximadas, sem reproduzir logotipos).
 */
export interface BrandMark {
  key: string;
  label: string;
  monogram: string;
  bg: string;
  fg: string;
}

type Rule = [RegExp, BrandMark];

const W = '#ffffff';
const mk = (key: string, label: string, monogram: string, bg: string, fg = W): BrandMark => ({
  key,
  label,
  monogram,
  bg,
  fg,
});

const INSTITUTIONS: Rule[] = [
  [/nubank|roxinho|ultravioleta|\bnu\b/, mk('nubank', 'Nubank', 'Nu', '#820ad1')],
  [/itau/, mk('itau', 'Itaú', 'it', '#ec7000', '#003399')],
  [/bradesco/, mk('bradesco', 'Bradesco', 'B', '#cc092f')],
  [/banco do brasil|\bbb\b/, mk('bb', 'Banco do Brasil', 'BB', '#fcfc30', '#0038a8')],
  [/santander/, mk('santander', 'Santander', 'S', '#ec0000')],
  [/caixa|\bcef\b/, mk('caixa', 'Caixa', 'CX', '#005ca9', '#f39200')],
  [/\binter\b/, mk('inter', 'Inter', 'in', '#ff7a00')],
  [/\bc6\b/, mk('c6', 'C6 Bank', 'C6', '#242424')],
  [/btg/, mk('btg', 'BTG Pactual', 'BTG', '#0b2341')],
  [/\bxp\b|xpi/, mk('xp', 'XP', 'XP', '#111111', '#ffd400')],
  [/mercado ?pago/, mk('mercadopago', 'Mercado Pago', 'MP', '#00b1ea')],
  [/picpay/, mk('picpay', 'PicPay', 'P', '#21c25e')],
  [/pagbank|pagseguro/, mk('pagbank', 'PagBank', 'PB', '#1bb99a')],
  [/safra/, mk('safra', 'Safra', 'Sf', '#0f2b5b', '#c8a96a')],
  [/sicredi/, mk('sicredi', 'Sicredi', 'Sc', '#3fa110')],
  [/sicoob/, mk('sicoob', 'Sicoob', 'Sb', '#003641', '#00ae9d')],
  [/neon/, mk('neon', 'Neon', 'N', '#00e5ff', '#0b1f3a')],
  [/nomad/, mk('nomad', 'Nomad', 'No', '#ffd000', '#111111')],
  [/wise/, mk('wise', 'Wise', 'W', '#9fe870', '#163300')],
  [/revolut/, mk('revolut', 'Revolut', 'R', '#191c1f')],
  [/\bpan\b/, mk('pan', 'Banco Pan', 'Pan', '#0088cc')],
  [/tesouro|selic/, mk('tesouro', 'Tesouro Direto', 'TD', '#1d4f91')],
  [/binance/, mk('binance', 'Binance', 'Bn', '#1e2026', '#f0b90b')],
];

const CARD_BRANDS: Rule[] = [
  [/visa/, mk('visa', 'Visa', 'VISA', '#1a1f71')],
  [/master/, mk('mastercard', 'Mastercard', 'MC', '#eb001b', '#f79e1b')],
  [/\belo\b/, mk('elo', 'Elo', 'elo', '#000000', '#ffcb05')],
  [/american express|amex/, mk('amex', 'American Express', 'AX', '#2e77bb')],
  [/hipercard/, mk('hipercard', 'Hipercard', 'H', '#b3131b')],
  [/diners/, mk('diners', 'Diners Club', 'DC', '#0079be')],
];

function norm(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function match(rules: Rule[], text: string): BrandMark | null {
  const t = norm(text);
  for (const [re, mark] of rules) if (re.test(t)) return mark;
  return null;
}

/** Monograma genérico: iniciais do nome sobre a cor cadastrada (ou neutra). */
export function genericMark(name: string, color?: string | null): BrandMark {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const [a, b] = words;
  const monogram = a && b ? `${a[0]}${b[0]}`.toUpperCase() : (a ?? '?').slice(0, 2).toUpperCase();
  return mk('generic', name, monogram, color || '#475569');
}

export function institutionMark(name: string, color?: string | null): BrandMark {
  return match(INSTITUTIONS, name) ?? genericMark(name, color);
}

export function cardBrandMark(brand: string | null | undefined, name = ''): BrandMark | null {
  return match(CARD_BRANDS, `${brand ?? ''} ${name}`);
}
