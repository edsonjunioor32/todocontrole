/**
 * Modo de demonstração SÓ para desenvolvimento (`VITE_DEMO=1 npm run dev -w apps/web`).
 * Substitui o `fetch` da API por respostas fictícias nos formatos reais dos contratos
 * (lib/types.ts). É carregado por import dinâmico atrás de `import.meta.env.DEV`, então o
 * build de produção elimina este módulo por completo (ver session.svelte.ts).
 */
import type {
  Account,
  BudgetStatusRow,
  Card,
  Category,
  DashboardSummary,
  Goal,
  InvoiceDetail,
  InvoiceSummary,
  Person,
  Receivable,
  Recurrence,
  ReportGroupBy,
  ReportSummary,
  Transaction,
} from './types.ts';

const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const ym = (offset = 0) => {
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const M = ym();
const NEXT = ym(1);

const accounts: Account[] = [
  {
    id: 'a1',
    name: 'Nubank',
    type: 'checking',
    openingBalanceCents: 452090,
    color: '#820AD1',
    archived: false,
  },
  {
    id: 'a2',
    name: 'Itaú',
    type: 'checking',
    openingBalanceCents: 1830050,
    color: '#EC7000',
    archived: false,
  },
  {
    id: 'a3',
    name: 'Carteira',
    type: 'wallet',
    openingBalanceCents: 32000,
    color: '#f59e0b',
    archived: false,
  },
  {
    id: 'a4',
    name: 'XP Investimentos',
    type: 'investment',
    openingBalanceCents: 5400000,
    color: '#111827',
    archived: false,
  },
];
const cards: Card[] = [
  {
    id: 'c1',
    name: 'Nubank Ultravioleta',
    brand: 'Mastercard',
    limitCents: 1500000,
    closingDay: 3,
    dueDay: 10,
    paymentAccountId: 'a1',
    color: '#820AD1',
    archived: false,
  },
  {
    id: 'c2',
    name: 'Itaú Personnalité',
    brand: 'Visa',
    limitCents: 2000000,
    closingDay: 20,
    dueDay: 28,
    paymentAccountId: 'a2',
    color: '#EC7000',
    archived: false,
  },
];
const categories: Category[] = [
  {
    id: 'k1',
    name: 'Alimentação',
    parentId: null,
    kind: 'expense',
    icon: null,
    color: '#f43f5e',
    budgetAlerts: true,
  },
  {
    id: 'k1a',
    name: 'Supermercado',
    parentId: 'k1',
    kind: 'expense',
    icon: null,
    color: '#fb7185',
    budgetAlerts: true,
  },
  {
    id: 'k2',
    name: 'Moradia',
    parentId: null,
    kind: 'expense',
    icon: null,
    color: '#6366f1',
    budgetAlerts: true,
  },
  {
    id: 'k3',
    name: 'Transporte',
    parentId: null,
    kind: 'expense',
    icon: null,
    color: '#06b6d4',
    budgetAlerts: true,
  },
  {
    id: 'k4',
    name: 'Lazer',
    parentId: null,
    kind: 'expense',
    icon: null,
    color: '#f59e0b',
    budgetAlerts: false,
  },
  {
    id: 'k5',
    name: 'Salário',
    parentId: null,
    kind: 'income',
    icon: null,
    color: '#10b981',
    budgetAlerts: false,
  },
];
const people: Person[] = [
  { id: 'p0', name: 'Eu', isSelf: true, pixKey: null, defaultCardId: null },
  { id: 'p1', name: 'Ana', isSelf: false, pixKey: 'ana@exemplo.com', defaultCardId: 'c1' },
  { id: 'p2', name: 'Bruno', isSelf: false, pixKey: null, defaultCardId: null },
];

let seq = 0;
function tx(
  p: Partial<Transaction> & Pick<Transaction, 'type' | 'description' | 'amountCents' | 'date'>,
): Transaction {
  const id = `t${++seq}`;
  const splits = p.splits ?? [
    { id: `s${seq}`, transactionId: id, personId: 'p0', amountCents: p.amountCents },
  ];
  return {
    id,
    accountId: null,
    cardId: null,
    invoiceId: null,
    categoryId: null,
    status: 'paid',
    installmentGroupId: null,
    installmentNumber: null,
    installmentCount: null,
    source: 'web',
    note: null,
    ...p,
    splits,
  };
}
const transactions: Transaction[] = [
  tx({
    type: 'income',
    description: 'Salário',
    amountCents: 1250000,
    date: `${M}-05`,
    accountId: 'a2',
    categoryId: 'k5',
  }),
  tx({
    type: 'expense',
    description: 'Aluguel',
    amountCents: 280000,
    date: `${M}-06`,
    accountId: 'a2',
    categoryId: 'k2',
  }),
  tx({
    type: 'expense',
    description: 'Supermercado Pão de Açúcar',
    amountCents: 64390,
    date: `${M}-08`,
    cardId: 'c1',
    invoiceId: 'i1',
    categoryId: 'k1a',
  }),
  tx({
    type: 'expense',
    description: 'Jantar com a Ana',
    amountCents: 21000,
    date: `${M}-12`,
    cardId: 'c1',
    invoiceId: 'i1',
    categoryId: 'k4',
    splits: [
      { id: 'sx1', transactionId: 't4', personId: 'p0', amountCents: 10500 },
      { id: 'sx2', transactionId: 't4', personId: 'p1', amountCents: 10500 },
    ],
  }),
  tx({
    type: 'expense',
    description: 'Uber',
    amountCents: 3890,
    date: `${M}-14`,
    accountId: 'a1',
    categoryId: 'k3',
  }),
  tx({
    type: 'expense',
    description: 'Notebook',
    amountCents: 45000,
    date: `${M}-15`,
    cardId: 'c2',
    invoiceId: 'i2',
    categoryId: 'k4',
    installmentGroupId: 'g1',
    installmentNumber: 2,
    installmentCount: 10,
  }),
  tx({
    type: 'expense',
    description: 'Conta de luz',
    amountCents: 18920,
    date: `${M}-20`,
    accountId: 'a1',
    categoryId: 'k2',
    status: 'pending',
  }),
  tx({
    type: 'transfer',
    description: 'Aplicação XP',
    amountCents: 100000,
    date: `${M}-21`,
    accountId: 'a2',
  }),
];

const invoiceSummaries: InvoiceSummary[] = [
  {
    invoice: {
      id: 'i1',
      cardId: 'c1',
      referenceMonth: M,
      closingDate: `${M}-03`,
      dueDate: `${M}-10`,
      status: 'open',
      manualOverride: false,
      carriedBalanceCents: 0,
    },
    status: 'open',
    totalCents: 85390,
    paidCents: 0,
    payableCents: 85390,
    ownerCents: 74890,
    byPerson: [
      { personId: 'p0', amountCents: 74890 },
      { personId: 'p1', amountCents: 10500 },
    ],
    limitAvailableCents: 1414610,
    daysToClosing: 6,
    daysToDue: 13,
  },
  {
    invoice: {
      id: 'i2',
      cardId: 'c2',
      referenceMonth: M,
      closingDate: `${M}-20`,
      dueDate: `${M}-28`,
      status: 'closed',
      manualOverride: false,
      carriedBalanceCents: 0,
    },
    status: 'closed',
    totalCents: 45000,
    paidCents: 20000,
    payableCents: 25000,
    ownerCents: 45000,
    byPerson: [{ personId: 'p0', amountCents: 45000 }],
    limitAvailableCents: 1955000,
    daysToClosing: 0,
    daysToDue: 3,
  },
];

const summary: DashboardSummary = {
  month: M,
  accounts: accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    balanceCents: a.openingBalanceCents,
    projectedCents: a.id === 'a1' ? a.openingBalanceCents - 18920 : a.openingBalanceCents,
  })),
  selfSpendCents: 431700,
  openInvoices: invoiceSummaries.map((s) => ({
    invoiceId: s.invoice.id,
    cardId: s.invoice.cardId,
    cardName: cards.find((c) => c.id === s.invoice.cardId)?.name ?? '',
    referenceMonth: s.invoice.referenceMonth,
    closingDate: s.invoice.closingDate,
    dueDate: s.invoice.dueDate,
    status: s.status,
    totalCents: s.totalCents,
    payableCents: s.payableCents,
    ownerCents: s.ownerCents,
    thirdPartyCents: s.totalCents - s.ownerCents,
  })),
  openInvoicesTotal: { totalCents: 130390, ownerCents: 119890, thirdPartyCents: 10500 },
  duePerPerson: [
    {
      personId: 'p1',
      name: 'Ana',
      receivablesCents: 10500,
      openInvoicesCents: 0,
      totalCents: 10500,
    },
  ],
  nextMonth: { month: NEXT, totalCents: 325000, ownerCents: 314500, receivableCents: 10500 },
};

const budgets: BudgetStatusRow[] = [
  {
    budgetId: 'b1',
    categoryId: 'k1',
    categoryName: 'Alimentação',
    month: M,
    limitCents: 120000,
    spentCents: 64390,
    remainingCents: 55610,
    percent: 54,
    level: 'ok',
  },
  {
    budgetId: 'b2',
    categoryId: 'k4',
    categoryName: 'Lazer',
    month: M,
    limitCents: 60000,
    spentCents: 55500,
    remainingCents: 4500,
    percent: 93,
    level: 'warning',
  },
  {
    budgetId: 'b3',
    categoryId: 'k3',
    categoryName: 'Transporte',
    month: M,
    limitCents: 3000,
    spentCents: 3890,
    remainingCents: -890,
    percent: 130,
    level: 'exceeded',
  },
];
const goals: Goal[] = [
  {
    id: 'g1',
    name: 'Reserva de emergência',
    targetCents: 3000000,
    currentCents: 1850000,
    deadline: `${now.getFullYear() + 1}-06-30`,
    color: '#06b6d4',
    accountId: 'a4',
    progressPercent: 62,
  },
  {
    id: 'g2',
    name: 'Viagem',
    targetCents: 800000,
    currentCents: 120000,
    deadline: null,
    color: '#f59e0b',
    accountId: null,
    progressPercent: 15,
  },
];
const recurrences: Recurrence[] = [
  {
    id: 'r1',
    description: 'Aluguel',
    type: 'expense',
    rule: { freq: 'monthly', day: 6 },
    estimatedCents: 280000,
    accountId: 'a2',
    cardId: null,
    categoryId: 'k2',
    splits: [],
    startDate: `${M}-01`,
    endDate: null,
  },
  {
    id: 'r2',
    description: 'Streaming',
    type: 'expense',
    rule: { freq: 'monthly', day: 15 },
    estimatedCents: 5590,
    accountId: null,
    cardId: 'c1',
    categoryId: 'k4',
    splits: [],
    startDate: `${M}-01`,
    endDate: null,
  },
];
const receivables: Receivable[] = [
  {
    id: 'rc1',
    personId: 'p1',
    invoiceId: 'i1',
    amountCents: 10500,
    receivedCents: 0,
    status: 'pending',
    createdAt: `${M}-12T12:00:00Z`,
  },
  {
    id: 'rc2',
    personId: 'p2',
    invoiceId: null,
    amountCents: 8000,
    receivedCents: 3000,
    status: 'partial',
    createdAt: `${M}-02T12:00:00Z`,
  },
];

function report(groupBy: ReportGroupBy, from: string, to: string): ReportSummary {
  const base = { refundCents: 0, incomeCents: 0, thirdPartyExpenseCents: 0 };
  const groups = [
    { key: 'k2', label: 'Moradia', expenseCents: 298920 },
    { key: 'k1', label: 'Alimentação', expenseCents: 64390 },
    { key: 'k4', label: 'Lazer', expenseCents: 66000 },
    { key: 'k3', label: 'Transporte', expenseCents: 3890 },
  ].map((g, i) => ({
    ...base,
    ...g,
    netExpenseCents: g.expenseCents,
    selfExpenseCents: g.expenseCents - (i === 2 ? 10500 : 0),
    thirdPartyExpenseCents: i === 2 ? 10500 : 0,
    count: 2,
  }));
  return {
    from,
    to,
    groupBy,
    totals: {
      expenseCents: 433200,
      refundCents: 0,
      netExpenseCents: 433200,
      incomeCents: 1250000,
      selfExpenseCents: 422700,
      thirdPartyExpenseCents: 10500,
      count: 8,
    },
    groups,
  };
}

function route(method: string, url: URL): unknown {
  const p = url.pathname.replace(/^.*?\/api\//, '/api/');
  const get = method === 'GET';
  if (p === '/api/auth/me') return { ownerId: 'demo' };
  if (get && p === '/api/accounts') return accounts;
  if (get && p === '/api/cards') return cards;
  if (get && p === '/api/categories') return categories;
  if (get && p === '/api/people') return people;
  if (get && p === '/api/aliases') return [];
  if (get && p === '/api/transactions') {
    const cardId = url.searchParams.get('cardId');
    return transactions.filter((t) => !cardId || t.cardId === cardId);
  }
  if (get && p === '/api/summary') return summary;
  if (get && p === '/api/reports/summary') {
    return report(
      (url.searchParams.get('groupBy') ?? 'category') as ReportGroupBy,
      url.searchParams.get('from') ?? `${M}-01`,
      url.searchParams.get('to') ?? `${M}-28`,
    );
  }
  if (get && p === '/api/reports/drilldown')
    return transactions.filter((t) => t.type === 'expense');
  if (get && p === '/api/budgets/status') return budgets;
  if (get && p === '/api/budgets') {
    return budgets.map((b) => ({
      id: b.budgetId,
      categoryId: b.categoryId,
      month: b.month,
      limitCents: b.limitCents,
    }));
  }
  if (get && p === '/api/goals') return goals;
  if (get && p === '/api/recurrences') return recurrences;
  if (get && p === '/api/invoices') {
    const cardId = url.searchParams.get('cardId');
    return invoiceSummaries.filter((s) => !cardId || s.invoice.cardId === cardId);
  }
  const inv = /^\/api\/invoices\/([^/]+)$/.exec(p);
  if (get && inv) {
    const s = invoiceSummaries.find((x) => x.invoice.id === inv[1]);
    if (!s) return undefined;
    const detail: InvoiceDetail = {
      ...s,
      items: transactions
        .filter((t) => t.invoiceId === s.invoice.id)
        .map(({ splits: _s, ...rest }) => rest),
    };
    return detail;
  }
  if (get && p === '/api/receivables') return receivables;
  if (get && p === '/api/telegram/status') return { linked: false, chatId: null, linkedAt: null };
  // Escritas: aceitas e ignoradas (dados fictícios em memória).
  if (!get) return { transactionIds: [], installmentGroupId: null, idempotent: true, deleted: 0 };
  return [];
}

export async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  );
  const data = route((init?.method ?? 'GET').toUpperCase(), url);
  await new Promise((r) => setTimeout(r, 60));
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
