import { describe, expect, it } from 'vitest';
import { OpenAICompatibleProvider, extractMessage, type LLMProvider } from '../src/llm/provider.ts';
import { seed, setup, type Ctx } from './helpers.ts';

const CHAT = 4242;
let updateId = 1000;
const msg = (text: string, chat = CHAT) => ({
  update_id: ++updateId,
  message: { message_id: updateId, chat: { id: chat }, text },
});
const cb = (data: string, chat = CHAT) => ({
  update_id: ++updateId,
  callback_query: { id: `cb${updateId}`, data, message: { chat: { id: chat } } },
});

async function pair(ctx: Ctx) {
  const r = await ctx.call<{ data: { code: string } }>('POST', '/telegram/pairing-code');
  await ctx.webhook(msg(`/start ${r.body.data.code}`));
  expect(ctx.bot.isLinked(String(CHAT))).toBe(true);
}

function buttonData(ctx: Ctx, label: RegExp): string {
  const last = ctx.telegram.last();
  const btn = last?.buttons?.flat().find((b) => label.test(b.text));
  if (!btn) throw new Error(`botão ${label} não encontrado em ${JSON.stringify(last)}`);
  return btn.callback_data;
}

describe('webhook do Telegram', () => {
  it('rejeita segredo inválido com 401', async () => {
    const ctx = await setup();
    expect((await ctx.webhook(msg('oi'), 'errado')).status).toBe(401);
    expect((await ctx.webhook(msg('oi'), '')).status).toBe(401);
  });

  it('chat não vinculado recebe recusa genérica', async () => {
    const ctx = await setup();
    const res = await ctx.webhook(msg('mercado 230 nubank', 999));
    expect(await res.json()).toMatchObject({ result: 'refused' });
    expect(ctx.telegram.last()?.text).toBe('Este bot é privado.');
  });

  it('payload inválido é ignorado', async () => {
    const ctx = await setup();
    expect(await (await ctx.webhook({ foo: 1 })).json()).toMatchObject({ ignored: true });
  });

  it('pareamento bloqueia depois de 5 tentativas erradas', async () => {
    const ctx = await setup();
    const r = await ctx.call<{ data: { code: string } }>('POST', '/telegram/pairing-code');
    for (let i = 0; i < 5; i++) await ctx.webhook(msg('/start ZZZZZZZZ'));
    await ctx.webhook(msg(`/start ${r.body.data.code}`));
    expect(ctx.bot.isLinked(String(CHAT))).toBe(false);
  });

  it('pareamento expira em 10 minutos', async () => {
    const ctx = await setup();
    const r = await ctx.call<{ data: { code: string } }>('POST', '/telegram/pairing-code');
    ctx.setNow(new Date('2026-11-28T15:11:00Z'));
    await ctx.webhook(msg(`/start ${r.body.data.code}`));
    expect(ctx.bot.isLinked(String(CHAT))).toBe(false);
  });

  it('idempotência por update_id', async () => {
    const ctx = await setup();
    await pair(ctx);
    const u = msg('/proximo');
    expect(await (await ctx.webhook(u)).json()).toMatchObject({ result: 'ok' });
    expect(await (await ctx.webhook(u)).json()).toMatchObject({ result: 'duplicate' });
  });

  it('lançar → confirmar → desfazer', async () => {
    const ctx = await setup();
    const s = await seed(ctx);
    await pair(ctx);
    await ctx.webhook(msg('mercado 230 nubank metade esposa'));
    const draft = ctx.telegram.last();
    expect(draft?.text).toContain('R$ 230,00');
    expect(draft?.text).toContain('Nubank');
    expect(draft?.text).toContain('Ana 50%');
    // nada gravado antes da confirmação
    expect((await ctx.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(0);

    await ctx.webhook(cb(buttonData(ctx, /Confirmar/)));
    expect(ctx.telegram.last()?.text).toContain('Lançado');
    expect(ctx.telegram.last()?.text).toContain('Sua parte: R$ 115,00');
    const txs = (
      await ctx.call<{ data: { cardId: string; splits: { amountCents: number }[] }[] }>(
        'GET',
        '/transactions',
      )
    ).body.data;
    expect(txs).toHaveLength(1);
    expect(txs[0]?.cardId).toBe(s.nubank.id);
    expect(txs[0]?.splits.map((x) => x.amountCents)).toEqual([11500, 11500]);

    // confirmar de novo não duplica
    await ctx.webhook(msg('/desfazer'));
    expect(ctx.telegram.last()?.text).toContain('desfeito');
    expect((await ctx.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(0);
  });

  it('ambíguo → escolher → confirmar', async () => {
    const ctx = await setup();
    await seed(ctx);
    await pair(ctx);
    await ctx.webhook(msg('uber 23,90'));
    expect(ctx.telegram.last()?.text).toContain('Escolha o pagamento');
    await ctx.webhook(cb(buttonData(ctx, /^Itaú$/)));
    await ctx.webhook(cb(buttonData(ctx, /Confirmar/)));
    const txs = (
      await ctx.call<{ data: { accountId: string; amountCents: number }[] }>('GET', '/transactions')
    ).body.data;
    expect(txs[0]?.amountCents).toBe(2390);
  });

  it('parcelado para a mãe e corrigir/desfazer rascunho', async () => {
    const ctx = await setup();
    await seed(ctx);
    await pair(ctx);
    await ctx.webhook(msg('tênis 600 em 3x no xp pra mãe'));
    expect(ctx.telegram.last()?.text).toContain('em 3x');
    await ctx.webhook(cb(buttonData(ctx, /Confirmar/)));
    expect((await ctx.call<{ data: unknown[] }>('GET', '/transactions')).body.data).toHaveLength(3);

    await ctx.webhook(msg('pizza 80 nubank'));
    await ctx.webhook(cb(buttonData(ctx, /Corrigir/)));
    expect(ctx.telegram.last()?.text).toContain('corrigida');
    await ctx.webhook(msg('pizza 80 nubank'));
    await ctx.webhook(cb(buttonData(ctx, /Desfazer/)));
    expect(ctx.telegram.last()?.text).toContain('descartado');
    await ctx.webhook(cb('c:inexistente'));
    expect(ctx.telegram.answered.at(-1)?.text).toBe('Rascunho não encontrado');
  });

  it('comandos e mensagens sem valor', async () => {
    const ctx = await setup();
    await seed(ctx);
    await pair(ctx);
    await ctx.webhook(msg('/saldo'));
    expect(ctx.telegram.last()?.text).toContain('Itaú: R$ 0,00');
    await ctx.webhook(msg('/devendo'));
    expect(ctx.telegram.last()?.text).toContain('Ninguém');
    await ctx.webhook(msg('mercado nubank'));
    expect(ctx.telegram.last()?.text).toContain('Qual o valor');
    await ctx.webhook(msg('oi tudo bem'));
    expect(ctx.telegram.last()?.text).toContain('Exemplos');
    await ctx.webhook(msg('quanto minha mãe me deve?'));
    expect(ctx.telegram.last()?.text).toContain('Ninguém');
  });

  it('revogar vínculo pelo app', async () => {
    const ctx = await setup();
    await pair(ctx);
    expect(
      (await ctx.call<{ data: { revoked: number } }>('DELETE', '/telegram/connection')).body.data
        .revoked,
    ).toBe(1);
    expect(ctx.bot.isLinked(String(CHAT))).toBe(false);
  });

  it('usa a IA quando válida e cai para o parser quando falha', async () => {
    const good: LLMProvider = {
      extract: async <T>() =>
        ({
          intent: 'create_transaction',
          type: 'expense',
          description: 'Padaria',
          amount_cents: 1234,
          date: '2026-11-28',
          payment: null,
          installments: 1,
          category_hint: null,
          split: [],
          missing: ['payment'],
        }) as T,
    };
    const bad: LLMProvider = {
      extract: async () => {
        throw new Error('timeout');
      },
    };
    const invalid: LLMProvider = { extract: async <T>() => ({ intent: 'hack' }) as T };
    expect((await extractMessage(good, 'x', '2026-11-28', {})).via).toBe('llm');
    const fb = await extractMessage(bad, 'uber 23,90', '2026-11-28', {});
    expect(fb).toMatchObject({ via: 'parser', extraction: { amount_cents: 2390 } });
    expect((await extractMessage(invalid, 'uber 10', '2026-11-28', {})).via).toBe('parser');

    const ctx = await setup({ llm: bad });
    await seed(ctx);
    await pair(ctx);
    await ctx.webhook(msg('mercado 50 nubank'));
    expect(ctx.telegram.last()?.text).toContain('R$ 50,00');
  });
});

describe('OpenAICompatibleProvider', () => {
  it('envia temperatura 0, schema e lê o JSON', async () => {
    let body: Record<string, unknown> = {};
    let auth = '';
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      auth = new Headers(init.headers).get('authorization') ?? '';
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '```json\n{"ok":true}\n```' } }] }),
      );
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({
      baseUrl: 'http://llm.test/v1/',
      model: 'm',
      apiKey: 'k',
      fetchImpl,
    });
    expect(await p.extract({ system: 's', user: 'u', jsonSchema: {} })).toEqual({ ok: true });
    expect(body).toMatchObject({ model: 'm', temperature: 0 });
    expect(auth).toBe('Bearer k');
  });

  it('tenta de novo e propaga erro', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('x', { status: 500 });
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({ baseUrl: 'http://llm.test', model: 'm', fetchImpl });
    await expect(p.extract({ system: 's', user: 'u', jsonSchema: {} })).rejects.toThrow('500');
    expect(calls).toBe(2);
  });
});
