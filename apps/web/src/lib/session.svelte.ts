import { createApi, DEFAULT_API_URL, localTokenStore } from './api.ts';

class Session {
  loggedIn = $state(Boolean(localTokenStore.get()));
}

export const session = new Session();

export const api = createApi({
  baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
  tokens: {
    get: () => localTokenStore.get(),
    set: (t) => {
      localTokenStore.set(t);
      session.loggedIn = Boolean(t);
    },
  },
  onUnauthorized: () => {
    session.loggedIn = false;
  },
});
