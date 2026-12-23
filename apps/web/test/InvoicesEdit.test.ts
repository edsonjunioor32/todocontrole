import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import type { InvoiceDetail, Transaction } from '../src/lib/types.ts';
import Invoices from '../src/routes/Invoices.svelte';

const { getInvoice, listInvoices, getTransaction, updateTransaction } = vi.hoisted(() => ({
  getInvoice: vi.fn(),
  listInvoices: vi.fn(),
  getTransaction: vi.fn(),
  updateTransaction: vi.fn(),
}));

vi.mock('../src/lib/format.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/format.ts')>()),
  currentMonth: () => '2027-01',
}));

vi.mock('../src/lib/session.svelte.ts', () => ({
  api: {
    accounts: { list: async () => [{ id: 'acc-1', name: 'Conta Principal', archived: false }] },
    cards: {
      list: async () => [{ id: 'card-1', name: 'Ourocard', limitCents: 100000, archived: false }],
    },
    categories: {
      list: async () => [{ id: 'cat-1', name: 'Compras', parentId: null, kind: 'expense' }],
    },
    people: {
      list: async () => [
        { id: 'self', name: 'Eu', isSelf: true },
        { id: 'ana', name: 'Ana', isSelf: false },
      ],
    },
    invoices: {
      list: listInvoices,
      get: getInvoice,
      adjust: vi.fn(),
      pay: vi.fn(),
      close: vi.fn(),
      billing: vi.fn(),
    },
    transactions: {
      get: getTransaction,
      update: updateTransaction,
      create: vi.fn(),
    },
  },
}));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeExpense(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx-1',
    type: 'expense',
    description: 'Geladeira (2/10)',
    amountCents: 30000,
    date: '2027-01-05',
    accountId: null,
    cardId: 'card-1',
    invoiceId: 'inv-1',
    categoryId: 'cat-1',
    status: 'pending',
    installmentGroupId: 'grp-1',
    installmentNumber: 2,
    installmentCount: 10,
    source: 'ourocard',
    note: 'Parcela conferida',
    splits: [
      { id: 'sp-1', transactionId: 'tx-1', personId: 'self', amountCents: 15000 },
      { id: 'sp-2', transactionId: 'tx-1', personId: 'ana', amountCents: 15000 },
    ],
    ...overrides,
  };
}

function makePayment(): Transaction {
  return makeExpense({
    id: 'pay-1',
    type: 'invoice_payment',
    description: 'Pagamento fatura Ourocard',
    amountCents: 5000,
    status: 'paid',
    installmentGroupId: null,
    installmentNumber: null,
    installmentCount: null,
    splits: [],
  });
}

function makeInvoice(id: string, refMonth: string, items: Transaction[]): InvoiceDetail {
  return {
    invoice: {
      id,
      cardId: 'card-1',
      referenceMonth: refMonth,
      closingDate: `${refMonth}-08`,
      dueDate: `${refMonth}-15`,
      status: 'open',
      manualOverride: false,
      carriedBalanceCents: 0,
    },
    status: 'open',
    totalCents: 30000,
    paidCents: 5000,
    payableCents: 25000,
    ownerCents: 15000,
    byPerson: [
      { personId: 'self', amountCents: 15000 },
      { personId: 'ana', amountCents: 15000 },
    ],
    limitAvailableCents: 70000,
    daysToClosing: 5,
    daysToDue: 12,
    items: items.map(({ splits: _splits, ...rest }) => rest),
  };
}

const invJan = makeInvoice('inv-1', '2027-01', [makeExpense(), makePayment()]);
const invFeb = makeInvoice('inv-2', '2027-02', [
  makeExpense({
    id: 'tx-2',
    description: 'Geladeira (3/10)',
    invoiceId: 'inv-2',
    installmentNumber: 3,
  }),
]);

beforeEach(() => {
  vi.resetAllMocks();
  listInvoices.mockResolvedValue([invJan, invFeb]);
  getInvoice.mockImplementation(async (id: string) => (id === 'inv-2' ? invFeb : invJan));
  getTransaction.mockResolvedValue(makeExpense());
  updateTransaction.mockResolvedValue(makeExpense({ amountCents: 31000 }));
});

describe('edição de transações na tela de Faturas', () => {
  it('abre TransactionForm com splits completos, edita só a parcela atual e recarrega a fatura', async () => {
    render(Invoices);
    await screen.findByText('Geladeira (2/10)');

    await fireEvent.click(screen.getByRole('button', { name: 'Editar Geladeira (2/10)' }));
    await waitFor(() => expect(getTransaction).toHaveBeenCalledWith('tx-1'));
    expect(await screen.findByRole('dialog', { name: 'Editar Lançamento' })).toBeVisible();

    const amountInput = screen.getByLabelText('Valor (R$)', { selector: 'input[name="amount"]' });
    expect(amountInput).toHaveValue('300,00');
    await fireEvent.input(amountInput, { target: { value: '310,00' } });

    const descInput = screen.getByLabelText('Descrição');
    await fireEvent.input(descInput, { target: { value: 'Geladeira (2/10) ajustada' } });

    await fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(updateTransaction).toHaveBeenCalledTimes(1));
    expect(updateTransaction).toHaveBeenCalledWith(
      'tx-1',
      {
        description: 'Geladeira (2/10) ajustada',
        amountCents: 31000,
        date: '2027-01-05',
        categoryId: 'cat-1',
        status: 'pending',
        note: 'Parcela conferida',
        splits: [{ personId: 'ana', amountCents: 15000 }],
      },
      undefined,
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Editar Lançamento' })).not.toBeInTheDocument(),
    );
    expect(listInvoices).toHaveBeenCalledTimes(2);
    expect(getInvoice).toHaveBeenCalledTimes(2);
  });

  it('pede confirmação em fatura fechada: cancelar não reenvia; confirmar reenvia com confirmClosedInvoices', async () => {
    const closedErr = new ApiError(409, 'invoice_closed', {
      error: 'invoice_closed',
      invoiceIds: ['inv-1'],
    });
    updateTransaction.mockRejectedValueOnce(closedErr);

    render(Invoices);
    await screen.findByText('Geladeira (2/10)');
    await fireEvent.click(screen.getByRole('button', { name: 'Editar Geladeira (2/10)' }));
    await screen.findByRole('dialog', { name: 'Editar Lançamento' });

    await fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    const closedDialog = await screen.findByRole('dialog', { name: 'Fatura fechada' });
    expect(closedDialog).toBeVisible();

    await fireEvent.click(within(closedDialog).getByRole('button', { name: 'Cancelar' }));
    await tick();
    expect(updateTransaction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Editar Lançamento' })).toBeVisible();

    updateTransaction.mockRejectedValueOnce(closedErr).mockResolvedValueOnce(makeExpense());
    await fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    const closedDialog2 = await screen.findByRole('dialog', { name: 'Fatura fechada' });
    await fireEvent.click(
      within(closedDialog2).getByRole('button', { name: 'Alterar mesmo assim' }),
    );

    await waitFor(() => expect(updateTransaction).toHaveBeenCalledTimes(3));
    expect(updateTransaction).toHaveBeenLastCalledWith(
      'tx-1',
      expect.objectContaining({ confirmClosedInvoices: true }),
      undefined,
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Editar Lançamento' })).not.toBeInTheDocument(),
    );
  });

  it('não exibe botão de editar para pagamentos de fatura', async () => {
    render(Invoices);
    await screen.findByText('Pagamento fatura Ourocard');
    expect(
      screen.queryByRole('button', { name: 'Editar Pagamento fatura Ourocard' }),
    ).not.toBeInTheDocument();
  });

  it('ignora retorno tardio de transactions.get ao trocar de fatura', async () => {
    const slowTx = deferred<Transaction>();
    getTransaction.mockReturnValueOnce(slowTx.promise);

    render(Invoices);
    await screen.findByText('Geladeira (2/10)');
    await fireEvent.click(screen.getByRole('button', { name: 'Editar Geladeira (2/10)' }));

    await fireEvent.change(screen.getByLabelText('Fatura'), { target: { value: 'inv-2' } });
    await screen.findByText('Geladeira (3/10)');

    slowTx.resolve(makeExpense());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await tick();
    expect(screen.queryByRole('dialog', { name: 'Editar Lançamento' })).not.toBeInTheDocument();
  });
});
