import { describe, expect, it } from 'vitest';
import { runNotifications } from '../src/cron.ts';
import { createLogger } from '../src/lib/logger.ts';
import { seed, setup, type Ctx } from './helpers.ts';

const CHAT = 5151;
let updateId = 5000;
const msg = (text: string) => ({
  update_id: ++updateId,
  message: { message_id: updateId, chat: { id: CHAT }, text },
});

async function pair(ctx: Ctx) {
  const r = await ctx.call<{ data: { code: string } }>('POST', '/telegram/pairing-code');
  await ctx.webhook(msg(`/start ${r.body.data.code}`));
}

describe('status do Telegram', () => {
  it('informa se está vinculado, o chat e desde quando', async () => {
    const ctx = await setup();
    type S = { data: { linked: boolean; chatId: string | null; linkedAt: string | null } };
    expect((await ctx.call<S>('GET', '/telegram/status')).body.data).toEqual({
      linked: false,
      chatId: null,
      linkedAt: null,
    });
    await pair(ctx);
    const st = (await ctx.call<S>('GET', '/telegram/status')).body.data;
    expect(st).toMatchObject({ linked: true, chatId: String(CHAT) });
    expect(st.linkedAt).toBeTruthy();
  });
});

describe('comandos do bot', () => {
  it('/resumo, /fatura, /orcamento e /hoje', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await pair(ctx);
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado',
      amountCents: 20000,
      date: '2026-11-28',
      cardId: s.nubank.id,
      categoryId: s.mercado.id,
      splits: [{ personId: s.wife.id, percent: 50 }],
    });
    await ctx.call('POST', '/budgets', {
      categoryId: s.mercado.id,
      month: '2026-11',
      limitCents: 10000,
    });
    const send = async (t: string) => {
      await ctx.webhook(msg(t));
      return ctx.telegram.last()?.text ?? '';
    };
    expect(await send('/resumo')).toMatch(/Gasto do titular.*R\$ 100,00/s);
    expect(await send('/fatura nubank')).toMatch(/Nubank.*R\$ 200,00/s);
    expect(await send('/fatura')).toMatch(/Nubank/);
    expect(await send('/fatura inexistente')).toMatch(/não encontrei/i);
    expect(await send('/orcamento')).toMatch(/Mercado.*100%/s);
    expect(await send('/hoje')).toMatch(/Mercado/);
    expect(await send('/comando-desconhecido')).toMatch(/\/resumo/);
  });

  it('mensagens vazias de orçamento e fatura', async () => {
    const ctx = await setup();
    await pair(ctx);
    await ctx.webhook(msg('/orcamento'));
    expect(ctx.telegram.last()?.text).toMatch(/nenhum orçamento/i);
    await ctx.webhook(msg('/fatura'));
    expect(ctx.telegram.last()?.text).toMatch(/nenhuma fatura/i);
    await ctx.webhook(msg('/hoje'));
    expect(ctx.telegram.last()?.text).toMatch(/nada/i);
  });
});

describe('avisos do cron', () => {
  it('vencimento D-1, orçamento 80%/100% uma vez e resumo semanal na segunda', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    const logger = createLogger({}, true);
    // sem vínculo não envia nada
    expect(
      (
        await runNotifications(
          ctx.db,
          ctx.env.OWNER_ID,
          new Date('2026-11-28T12:00:00Z'),
          ctx.telegram,
          logger,
        )
      ).sent,
    ).toBe(0);
    await pair(ctx);
    await ctx.call('POST', '/recurrences', {
      description: 'Aluguel',
      rule: { freq: 'monthly', day: 29 },
      estimatedCents: 150000,
      accountId: s.itau.id,
      startDate: '2026-01-01',
    });
    await ctx.call('POST', '/recurrences/run');
    await ctx.call('POST', '/budgets', {
      categoryId: s.mercado.id,
      month: '2026-11',
      limitCents: 10000,
    });
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado',
      amountCents: 8500,
      date: '2026-11-20',
      accountId: s.itau.id,
      categoryId: s.mercado.id,
    });
    ctx.telegram.sent = [];
    const now = new Date('2026-11-28T12:00:00Z'); // sábado
    const r1 = await runNotifications(ctx.db, ctx.env.OWNER_ID, now, ctx.telegram, logger);
    const texts = ctx.telegram.sent.map((m) => m.text).join('\n');
    expect(texts).toMatch(/Amanhã vence.*Aluguel/s);
    expect(texts).toMatch(/Mercado.*85%/s);
    expect(r1.sent).toBe(2);
    expect((await runNotifications(ctx.db, ctx.env.OWNER_ID, now, ctx.telegram, logger)).sent).toBe(
      0,
    );

    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Mercado 2',
      amountCents: 2000,
      date: '2026-11-21',
      accountId: s.itau.id,
      categoryId: s.mercado.id,
    });
    ctx.telegram.sent = [];
    expect((await runNotifications(ctx.db, ctx.env.OWNER_ID, now, ctx.telegram, logger)).sent).toBe(
      1,
    );
    expect(ctx.telegram.last()?.text).toMatch(/estourou/);

    // fatura vence amanhã (Nubank vence dia 10) + segunda-feira
    await ctx.call('POST', '/transactions', {
      type: 'expense',
      description: 'Compra',
      amountCents: 5000,
      date: '2026-11-20',
      cardId: s.nubank.id,
    });
    ctx.telegram.sent = [];
    const monday = new Date('2026-12-07T12:00:00Z');
    await runNotifications(ctx.db, ctx.env.OWNER_ID, monday, ctx.telegram, logger);
    expect(ctx.telegram.sent.some((m) => /Resumo semanal/.test(m.text))).toBe(true);
    ctx.telegram.sent = [];
    await runNotifications(
      ctx.db,
      ctx.env.OWNER_ID,
      new Date('2026-12-09T12:00:00Z'),
      ctx.telegram,
      logger,
    );
    expect(ctx.telegram.sent.map((m) => m.text).join('\n')).toMatch(/Amanhã vence a fatura Nubank/);
  });
});
