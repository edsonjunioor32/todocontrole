import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.ts';
import { loadEnv } from '../src/env.ts';
import { setup } from './helpers.ts';

describe('senha', () => {
  it('hash scrypt verifica e rejeita', async () => {
    const h = await hashPassword('correta-123456');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correta-123456', h)).toBe(true);
    expect(await verifyPassword('errada', h)).toBe(false);
    expect(await verifyPassword('x', 'formato-invalido')).toBe(false);
  });
});

describe('env', () => {
  it('falha sem AUTH_PASSWORD_HASH', () => {
    expect(() => loadEnv({})).toThrow(/AUTH_PASSWORD_HASH/);
  });
});

describe('auth e health', () => {
  it('/health responde ok sem autenticação', async () => {
    const ctx = await setup();
    const res = await ctx.raw('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
  });

  it('401 sem token ou com token inválido', async () => {
    const ctx = await setup();
    expect((await ctx.raw('/api/accounts')).status).toBe(401);
    const bad = await ctx.raw('/api/accounts', {
      headers: { authorization: 'Bearer ' + 'x'.repeat(43) },
    });
    expect(bad.status).toBe(401);
  });

  it('login errado 401 e rate limit 429 depois de 5 tentativas', async () => {
    const ctx = await setup();
    const attempt = () =>
      ctx.raw('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
        body: JSON.stringify({ password: 'errada' }),
      });
    for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });

  it('token funciona e logout revoga', async () => {
    const ctx = await setup();
    expect((await ctx.call('GET', '/auth/me')).status).toBe(200);
    expect((await ctx.call('POST', '/auth/logout')).status).toBe(204);
    expect((await ctx.call('GET', '/auth/me')).status).toBe(401);
  });

  it('sessão expira em 30 dias', async () => {
    const ctx = await setup();
    ctx.setNow(new Date('2026-12-29T15:00:00Z'));
    expect((await ctx.call('GET', '/auth/me')).status).toBe(401);
  });

  it('CORS só para origens permitidas', async () => {
    const ctx = await setup();
    const ok = await ctx.raw('/api/accounts', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://edsonjunioor32.github.io',
        'access-control-request-method': 'GET',
      },
    });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://edsonjunioor32.github.io');
    const local = await ctx.raw('/api/accounts', {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'GET' },
    });
    expect(local.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const evil = await ctx.raw('/api/accounts', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' },
    });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('cabeçalhos de segurança', async () => {
    const ctx = await setup();
    const res = await ctx.raw('/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });
});
