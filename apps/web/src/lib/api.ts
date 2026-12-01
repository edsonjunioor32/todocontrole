import type { MonthlyExpenseSummary } from '@todocontrole/core';
import type {
  Account,
  BackupImportResult,
  Budget,
  BudgetStatusRow,
  DashboardSummary,
  Goal,
  LegacyImportResult,
  Recurrence,
  RecurrenceInput,
  ReportQuery,
  ReportSummary,
  StatementImportInput,
  StatementImportResult,
  TelegramStatus,
  Alias,
  Card,
  Category,
  CreatedTransactions,
  InvoiceDetail,
  InvoiceSummary,
  Person,
  Receivable,
  Transaction,
  TransactionCreate,
  TransactionPatch,
} from './types.ts';

export const DEFAULT_API_URL = 'https://todocontrole.161.153.104.121.sslip.io';
const TOKEN_KEY = 'tc.token';

export type EditScope = 'this' | 'following' | 'all';

/** IDs das faturas fechadas/pagas quando a API recusa um PATCH com 409 `invoice_closed`. */
export function closedInvoiceIds(err: unknown): string[] | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.body?.error !== 'invoice_closed')
    return null;
  const ids = err.body.invoiceIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface TokenStore {
  get(): string | null;
  set(token: string | null): void;
}

export const localTokenStore: TokenStore = {
  get() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* armazenamento indisponível: sessão só em memória */
    }
  },
};

export interface ApiOptions {
  baseUrl: string;
  tokens: TokenStore;
  fetch?: typeof fetch;
  onUnauthorized?: () => void;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type RequestOptions = { auth?: boolean; idempotencyKey?: string };
type Crud<T, I> = {
  list(): Promise<T[]>;
  create(input: I): Promise<T>;
  update(id: string, input: Partial<I>): Promise<T>;
  remove(id: string): Promise<void>;
};

export type AccountInput = Omit<Account, 'id' | 'color'> & { color?: string };
export type CardInput = Omit<Card, 'id' | 'color' | 'brand'> & { color?: string; brand?: string };
export type CategoryInput = Omit<Category, 'id' | 'color' | 'icon'> & {
  color?: string;
  icon?: string;
};
export type PersonInput = Pick<Person, 'name'> & {
  pixKey?: string | null;
  defaultCardId?: string | null;
};
export type AliasInput = Omit<Alias, 'id'>;
export type BudgetInput = Omit<Budget, 'id'>;
export type GoalInput = {
  name: string;
  targetCents: number;
  currentCents?: number;
  deadline?: string | null;
  color?: string | null;
  accountId?: string | null;
};

/** Frases exigidas pela API nas ações destrutivas. */
export const REPLACE_CONFIRMATION = 'SUBSTITUIR TUDO';
export const DELETE_ALL_CONFIRMATION = 'EXCLUIR TUDO';

export function createApi(opts: ApiOptions) {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function send(
    method: Method,
    path: string,
    body?: unknown,
    { auth = true, idempotencyKey }: RequestOptions = {},
  ) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
    const token = opts.tokens.get();
    if (auth && token) headers.authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new ApiError(0, 'Sem conexão com o servidor');
    }
    if (res.status === 401 && auth) {
      opts.tokens.set(null);
      opts.onUnauthorized?.();
      throw new ApiError(401, 'Sessão expirada. Entre novamente.');
    }
    return res;
  }

  async function request<T>(
    method: Method,
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    const res = await send(method, path, body, options);
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => null)) as
      ({ data?: T; error?: string } & Record<string, unknown>) | null;
    if (!res.ok) throw new ApiError(res.status, json?.error ?? `Erro ${res.status}`, json);
    return json?.data as T;
  }

  function crud<T, I>(path: string): Crud<T, I> {
    return {
      list: () => request<T[]>('GET', path),
      create: (input) => request<T>('POST', path, input),
      update: (id, input) => request<T>('PATCH', `${path}/${encodeURIComponent(id)}`, input),
      remove: (id) => request<void>('DELETE', `${path}/${encodeURIComponent(id)}`),
    };
  }

  /** GET autenticado que devolve o corpo como Blob (exportações). */
  async function download(path: string): Promise<Blob> {
    const res = await send('GET', path);
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, json?.error ?? `Erro ${res.status}`);
    }
    return res.blob();
  }

  const q = (params: Record<string, string | undefined>) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) s.set(k, v);
    const str = s.toString();
    return str ? `?${str}` : '';
  };

  return {
    async login(password: string): Promise<void> {
      const r = await request<{ token: string; expiresAt: string }>(
        'POST',
        '/api/auth/login',
        { password },
        { auth: false },
      );
      opts.tokens.set(r.token);
    },
    async logout(): Promise<void> {
      try {
        await request<void>('POST', '/api/auth/logout');
      } finally {
        opts.tokens.set(null);
      }
    },
    me: () => request<{ ownerId: string }>('GET', '/api/auth/me'),
    isLoggedIn: () => Boolean(opts.tokens.get()),

    accounts: crud<Account, AccountInput>('/api/accounts'),
    cards: crud<Card, CardInput>('/api/cards'),
    categories: crud<Category, CategoryInput>('/api/categories'),
    people: crud<Person, PersonInput>('/api/people'),
    aliases: crud<Alias, AliasInput>('/api/aliases'),

    transactions: {
      get: (id: string) =>
        request<Transaction>('GET', `/api/transactions/${encodeURIComponent(id)}`),
      list: (f: { month?: string; cardId?: string } = {}) =>
        request<Transaction[]>('GET', `/api/transactions${q(f)}`),
      create: (input: TransactionCreate) =>
        request<CreatedTransactions>('POST', '/api/transactions', input),
      update: (id: string, patch: TransactionPatch, scope?: EditScope) =>
        request<Transaction>(
          'PATCH',
          `/api/transactions/${encodeURIComponent(id)}${scope ? q({ scope }) : ''}`,
          patch,
        ),
      remove: (id: string, scope: 'this' | 'following' | 'all' = 'this') =>
        request<{ deleted: number }>(
          'DELETE',
          `/api/transactions/${encodeURIComponent(id)}${q({ scope })}`,
        ),
      confirm: (id: string, p: { amountCents?: number; date?: string } = {}) =>
        request<Transaction>('POST', `/api/transactions/${encodeURIComponent(id)}/confirm`, p),
      deleteAll: (confirm: string) =>
        request<{ deleted: number }>('POST', '/api/transactions/delete-all', { confirm }),
    },

    summary: (month?: string) => request<DashboardSummary>('GET', `/api/summary${q({ month })}`),
    monthlyExpenses: (p: {
      month: string;
      cardId?: string;
      categoryId?: string;
      source?: 'all' | 'cards' | 'accounts';
    }) => request<MonthlyExpenseSummary>('GET', `/api/expenses/monthly${q({ ...p })}`),

    reports: {
      summary: (p: ReportQuery) =>
        request<ReportSummary>('GET', `/api/reports/summary${q({ ...p })}`),
      drilldown: (p: ReportQuery & { key: string }) =>
        request<Transaction[]>('GET', `/api/reports/drilldown${q({ ...p })}`),
    },

    budgets: {
      ...crud<Budget, BudgetInput>('/api/budgets'),
      status: (month?: string) =>
        request<BudgetStatusRow[]>('GET', `/api/budgets/status${q({ month })}`),
    },

    goals: {
      ...crud<Goal, GoalInput>('/api/goals'),
      contribute: (id: string, p: { amountCents: number; date?: string; note?: string }) =>
        request<Goal>('POST', `/api/goals/${encodeURIComponent(id)}/contributions`, p),
    },

    recurrences: {
      ...crud<Recurrence, RecurrenceInput>('/api/recurrences'),
      run: () => request<unknown>('POST', '/api/recurrences/run'),
    },

    exports: {
      json: () => download('/api/export'),
      csv: () => download('/api/export/transactions.csv'),
    },

    imports: {
      backup: (backup: unknown, mode: 'merge' | 'replace', confirm?: string) =>
        request<BackupImportResult>('POST', '/api/import/backup', { backup, mode, confirm }),
      statement: (input: StatementImportInput) =>
        request<StatementImportResult>('POST', '/api/import/statement', input),
      legacy: (state: unknown, dryRun: boolean) =>
        request<LegacyImportResult>('POST', '/api/import/legacy', { state, dryRun }),
    },

    invoices: {
      list: (cardId?: string) => request<InvoiceSummary[]>('GET', `/api/invoices${q({ cardId })}`),
      get: (id: string) => request<InvoiceDetail>('GET', `/api/invoices/${encodeURIComponent(id)}`),
      adjust: (id: string, p: { closingDate?: string; dueDate?: string }) =>
        request<InvoiceDetail>('PATCH', `/api/invoices/${encodeURIComponent(id)}`, p),
      close: (id: string) =>
        request<unknown>('POST', `/api/invoices/${encodeURIComponent(id)}/close`),
      pay: (
        id: string,
        p: { amountCents: number; accountId: string; date?: string },
        idempotencyKey?: string,
      ) =>
        request<InvoiceDetail>('POST', `/api/invoices/${encodeURIComponent(id)}/payments`, p, {
          idempotencyKey,
        }),
      billing: (id: string, personId: string) =>
        request<{ text: string }>(
          'GET',
          `/api/invoices/${encodeURIComponent(id)}/billing/${encodeURIComponent(personId)}`,
        ),
    },

    receivables: {
      list: (personId?: string) =>
        request<Receivable[]>('GET', `/api/receivables${q({ personId })}`),
      pay: (
        id: string,
        p: { amountCents: number; date: string; accountId?: string },
        idempotencyKey?: string,
      ) =>
        request<Receivable>('POST', `/api/receivables/${encodeURIComponent(id)}/payments`, p, {
          idempotencyKey,
        }),
    },

    telegram: {
      pairingCode: () =>
        request<{ code: string; expiresAt: string }>('POST', '/api/telegram/pairing-code'),
      revoke: () => request<{ revoked: number }>('DELETE', '/api/telegram/connection'),
      status: () => request<TelegramStatus>('GET', '/api/telegram/status'),
    },
  };
}

export type Api = ReturnType<typeof createApi>;
