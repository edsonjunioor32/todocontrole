import { describe, expect, it } from 'vitest';
import { parseMessage } from '../src/parser.ts';

const today = '2026-11-28';
const ctx = {
  paymentAliases: [
    { alias: 'nubank', kind: 'card' as const },
    { alias: 'xp', kind: 'card' as const },
    { alias: 'itau', kind: 'account' as const },
  ],
  personAliases: ['esposa', 'mae', 'irmao'],
};

describe('parseMessage', () => {
  it('mercado 230 nubank metade esposa', () => {
    expect(parseMessage('mercado 230 nubank metade esposa', today, ctx)).toEqual({
      intent: 'create_transaction',
      type: 'expense',
      description: 'Mercado',
      amount_cents: 23000,
      date: today,
      payment: { kind: 'card', hint: 'nubank' },
      installments: 1,
      category_hint: 'mercado',
      split: [{ person_hint: 'esposa', percent: 50 }],
      missing: [],
    });
  });
  it('uber 23,90 sem pagamento', () => {
    const r = parseMessage('uber 23,90', today, ctx);
    expect(r).toMatchObject({ description: 'Uber', amount_cents: 2390, split: [] });
    expect(r.missing).toEqual(['payment']);
    expect(r.payment).toBeNull();
  });
  it('tênis 600 em 3x no xp pra mãe', () => {
    expect(parseMessage('tênis 600 em 3x no xp pra mãe', today, ctx)).toMatchObject({
      description: 'Tênis',
      amount_cents: 60000,
      installments: 3,
      payment: { kind: 'card', hint: 'xp' },
      split: [{ person_hint: 'mae', percent: 100 }],
      missing: [],
    });
  });
  it('salário 5000 itaú é receita em conta', () => {
    expect(parseMessage('salário 5000 itaú', today, ctx)).toMatchObject({
      type: 'income',
      description: 'Salário',
      amount_cents: 500000,
      payment: { kind: 'account', hint: 'itau' },
      category_hint: 'salario',
    });
  });
  it('sem contexto usa bancos conhecidos com tipo desconhecido', () => {
    expect(parseMessage('pizza 80 no inter', today).payment).toEqual({
      kind: 'unknown',
      hint: 'inter',
    });
    expect(parseMessage('pizza 80 picpay', today).payment).toEqual({
      kind: 'unknown',
      hint: 'picpay',
    });
  });
  it('datas relativas e explícitas', () => {
    expect(parseMessage('padaria 12 ontem', today).date).toBe('2026-11-27');
    expect(parseMessage('padaria 12 anteontem', today).date).toBe('2026-11-26');
    expect(parseMessage('padaria 12 hoje', today).date).toBe(today);
    expect(parseMessage('padaria 12 dia 05/11', today).date).toBe('2026-11-05');
    expect(parseMessage('padaria 12 em 05/11/2025', today).date).toBe('2025-11-05');
    expect(parseMessage('padaria 12 31/02', today).date).toBe(today);
  });
  it('percentual com pessoa e valor com R$', () => {
    expect(parseMessage('jantar R$ 150,00 30% irmão', today, ctx)).toMatchObject({
      amount_cents: 15000,
      split: [{ person_hint: 'irmao', percent: 30 }],
    });
    expect(parseMessage('almoço 40 dividido com esposa', today, ctx).split).toEqual([
      { person_hint: 'esposa', percent: 50 },
    ]);
  });
  it('descrição depois do valor', () => {
    expect(parseMessage('50 farmácia', today).description).toBe('Farmácia');
  });
  it('sem valor marca missing', () => {
    const r = parseMessage('mercado nubank', today, ctx);
    expect(r.intent).toBe('create_transaction');
    expect(r.missing).toContain('amount_cents');
    expect(r.amount_cents).toBeNull();
  });
  it.each([
    ['quanto gastei com mercado esse mês?', 'query_month_spend'],
    ['quanto minha mãe me deve?', 'query_receivables'],
    ['quanto vou pagar no próximo mês', 'query_next_month'],
    ['como está a fatura do nubank', 'query_invoice'],
    ['qual meu saldo', 'query_balance'],
    ['como está o orçamento', 'query_budget'],
    ['muda o último pra lazer', 'edit_last'],
    ['apaga o mercado de ontem', 'delete_transaction'],
    ['oi tudo bem', 'unknown'],
    ['', 'unknown'],
  ])('intenção de "%s" = %s', (text, intent) => {
    expect(parseMessage(text, today, ctx).intent).toBe(intent);
  });
});
