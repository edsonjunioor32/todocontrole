import { createApi, DEFAULT_API_URL, localTokenStore, type TokenStore } from './api.ts';

/**
 * Modo demonstração: somente em `vite dev` com VITE_DEMO=1. Em produção `import.meta.env.DEV`
 * vira `false`, o ramo é eliminado e o módulo ./demo.ts não entra no bundle.
 */
const DEMO = import.meta.env.DEV && import.meta.env.VITE_DEMO === '1';

const demoTokens: TokenStore = { get: () => 'demo', set: () => {} };
const tokenStore: TokenStore = DEMO ? demoTokens : localTokenStore;

class Session {
  loggedIn = $state(Boolean(tokenStore.get()));
}

export const session = new Session();

export const api = createApi({
  baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
  fetch: DEMO
    ? (...args: Parameters<typeof fetch>) => import('./demo.ts').then((m) => m.demoFetch(...args))
    : undefined,
  tokens: {
    get: () => tokenStore.get(),
    set: (t) => {
      tokenStore.set(t);
      session.loggedIn = Boolean(t);
    },
  },
  onUnauthorized: () => {
    session.loggedIn = false;
  },
});
