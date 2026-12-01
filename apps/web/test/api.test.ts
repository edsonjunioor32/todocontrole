import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi, type TokenStore } from '../src/lib/api.ts';

function memTokens(initial: string | null = null): TokenStore & { value: string | null } {
  const s = {
    value: initial,
    get: () => s.value,
    set: (t: string | null) => {
      s.value = t;
    },
  };
  return s;
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('cliente da API', () => {
  it('faz login, guarda o token e envia Bearer nas chamadas seguintes', async () => {
    const tokens = memTokens();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, { data: { token: 'tok123', expiresAt: 'x' } }))
      .mockResolvedValueOnce(json(200, { data: [{ id: 'a1' }] }));
    const api = createApi({ baseUrl: 'https://api.test/', tokens, fetch: fetchMock });

    await api.login('segredo');
    expect(tokens.value).toBe('tok123');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.test/api/auth/login');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ password: 'segredo' });
    expect((init?.headers as Record<string, string>).authorization).toBeUndefined();

    const rows = await api.accounts.list();
    expect(rows).toEqual([{ id: 'a1' }]);
    const [url2, init2] = fetchMock.mock.calls[1]!;
    expect(url2).toBe('https://api.test/api/accounts');
    expect((init2?.headers as Record<string, string>).authorization).toBe('Bearer tok123');
  });

  it('401 limpa o token e avisa para voltar ao login', async () => {
    const tokens = memTokens('velho');
    const onUnauthorized = vi.fn();
    const api = createApi({
      baseUrl: 'https://api.test',
      tokens,
      fetch: vi.fn<typeof fetch>().mockResolvedValue(json(401, { error: 'não autorizado' })),
      onUnauthorized,
    });
    await expect(api.invoices.list()).rejects.toMatchObject({ status: 401 });
    expect(tokens.value).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('senha errada no login não dispara o fluxo de sessão expirada', async () => {
    const onUnauthorized = vi.fn();
    const api = createApi({
      baseUrl: 'https://api.test',
      tokens: memTokens(),
      fetch: vi.fn<typeof fetch>().mockResolvedValue(json(401, { error: 'senha inválida' })),
      onUnauthorized,
    });
    await expect(api.login('x')).rejects.toThrow('senha inválida');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('propaga mensagem de erro da API e trata falha de rede', async () => {
    const api = createApi({
      baseUrl: 'https://api.test',
      tokens: memTokens('t'),
      fetch: vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json(422, { error: 'amountCents: valor deve ser positivo' }))
        .mockRejectedValueOnce(new TypeError('failed')),
    });
    const input = {
      type: 'expense' as const,
      description: 'x',
      amountCents: 0,
      date: '2026-01-01',
    };
    await expect(api.transactions.create(input)).rejects.toThrow('valor deve ser positivo');
    const err = await api.transactions.list().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(0);
  });

  it('monta query string e escopo de exclusão; logout revoga e limpa token', async () => {
    const tokens = memTokens('t');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, { data: [] }))
      .mockResolvedValueOnce(json(200, { data: { deleted: 3 } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = createApi({ baseUrl: 'https://api.test', tokens, fetch: fetchMock });
    await api.transactions.list({ month: '2026-03', cardId: 'c 1' });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'https://api.test/api/transactions?month=2026-03&cardId=c+1',
    );
    await expect(api.transactions.remove('t1', 'all')).resolves.toEqual({ deleted: 3 });
    expect(fetchMock.mock.calls[1]![0]).toBe('https://api.test/api/transactions/t1?scope=all');
    expect(fetchMock.mock.calls[1]![1]?.method).toBe('DELETE');
    await api.logout();
    expect(fetchMock.mock.calls[2]![0]).toBe('https://api.test/api/auth/logout');
    expect(tokens.value).toBeNull();
  });

  it.each(['invoices', 'receivables'] as const)(
    'envia a chave opcional no header de pagamentos de %s sem mudar o corpo',
    async (resource) => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, { data: {} }));
      const api = createApi({
        baseUrl: 'https://api.test',
        tokens: memTokens('t'),
        fetch: fetchMock,
      });
      const payment = { amountCents: 150, accountId: 'a1', date: '2026-01-01' };
      await api[resource].pay('id /', payment, 'payment-key');
      await api[resource].pay('id /', payment);

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(`https://api.test/api/${resource}/id%20%2F/payments`);
      expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('payment-key');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer t');
      expect(JSON.parse(String(init?.body))).toEqual(payment);
      expect(new Headers(fetchMock.mock.calls[1]![1]?.headers).has('Idempotency-Key')).toBe(false);
    },
  );
});
