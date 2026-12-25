import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceDetail, Transaction } from '../src/lib/types.ts';
import Invoices from '../src/routes/Invoices.svelte';

const { getInvoice, listInvoices, removeTransaction } = vi.hoisted(() => ({
  getInvoice: vi.fn(),
  listInvoices: vi.fn(),
  removeTransaction: vi.fn(),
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
      get: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      remove: removeTransaction,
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

function makeItem(
  overrides: Partial<Omit<Transaction, 'splits'>> = {},
): Omit<Transaction, 'splits'> {
  return {
    id: 'tx-single',
    type: 'expense',
    description: 'Café',
    amountCents: 2500,
    date: '2027-01-05',
    accountId: null,
    cardId: 'card-1',
    invoiceId: 'inv-open',
    categoryId: 'cat-1',
    status: 'pending',
    installmentGroupId: null,
    installmentNumber: null,
    installmentCount: null,
    source: 'app',
    note: null,
    ...overrides,
  };
}

const singleExpense = makeItem();
const installmentExpense = makeItem({
  id: 'tx-inst',
  description: 'Notebook (2/10)',
  amountCents: 40000,
  installmentGroupId: 'grp-nb',
  installmentNumber: 2,
  installmentCount: 10,
});
const refundItem = makeItem({
  id: 'tx-refund',
  type: 'refund',
  description: 'Estorno loja',
  amountCents: 5000,
});
const paymentItem = makeItem({
  id: 'pay-1',
  type: 'invoice_payment',
  description: 'Pagamento fatura Ourocard',
  amountCents: 10000,
  status: 'paid',
});

function makeInvoice(
  id: string,
  refMonth: string,
  status: InvoiceDetail['status'],
  items: Omit<Transaction, 'splits'>[],
): InvoiceDetail {
  return {
    invoice: {
      id,
      cardId: 'card-1',
      referenceMonth: refMonth,
      closingDate: `${refMonth}-08`,
      dueDate: `${refMonth}-15`,
      status: status === 'open' ? 'open' : 'closed',
      manualOverride: false,
      carriedBalanceCents: 0,
    },
    status,
    totalCents: 37500,
    paidCents: 10000,
    payableCents: 27500,
    ownerCents: 20000,
    byPerson: [
      { personId: 'self', amountCents: 20000 },
      { personId: 'ana', amountCents: 17500 },
    ],
    limitAvailableCents: 62500,
    daysToClosing: 5,
    daysToDue: 12,
    items,
  };
}

const invOpen = makeInvoice('inv-open', '2027-01', 'open', [
  singleExpense,
  installmentExpense,
  refundItem,
  paymentItem,
]);
const invClosed = makeInvoice('inv-closed', '2026-12', 'closed', [
  makeItem({ id: 'tx-closed', description: 'Jantar fechado', invoiceId: 'inv-closed' }),
  makeItem({
    id: 'tx-closed-inst',
    description: 'TV fechada (1/6)',
    invoiceId: 'inv-closed',
    installmentGroupId: 'grp-tv',
    installmentNumber: 1,
    installmentCount: 6,
  }),
]);

beforeEach(() => {
  vi.resetAllMocks();
  listInvoices.mockResolvedValue([invClosed, invOpen]);
  getInvoice.mockImplementation(async (id: string) => (id === 'inv-closed' ? invClosed : invOpen));
  removeTransaction.mockResolvedValue({ deleted: 1 });
});

describe('exclusão de transações na tela de Faturas', () => {
  it('exige confirmação para compra avulsa em fatura aberta e recarrega ao excluir', async () => {
    render(Invoices);
    await screen.findByText('Café');

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Café' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    expect(within(dialog).getByText(/Excluir “Café”/)).toBeVisible();

    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await tick();
    expect(removeTransaction).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Excluir lançamento' })).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Café' }));
    const dialog2 = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(dialog2).getByRole('button', { name: 'Excluir' }));

    await waitFor(() => expect(removeTransaction).toHaveBeenCalledWith('tx-single', 'this'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Excluir lançamento' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Lançamento excluído.')).toBeVisible();
    await waitFor(() => expect(listInvoices).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(getInvoice).toHaveBeenCalledTimes(2));
  });

  it('oferece escopo para compra parcelada (Só esta / Esta e as próximas / Todas)', async () => {
    removeTransaction.mockResolvedValueOnce({ deleted: 1 });
    render(Invoices);
    await screen.findByText('Notebook (2/10)');

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Notebook (2/10)' }));
    let dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    expect(within(dialog).getByRole('button', { name: 'Só esta' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Esta e as próximas' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Todas' })).toBeVisible();

    await fireEvent.click(within(dialog).getByRole('button', { name: 'Só esta' }));
    await waitFor(() => expect(removeTransaction).toHaveBeenCalledWith('tx-inst', 'this'));
    await screen.findByText('Lançamento excluído.');
    await screen.findByRole('button', { name: 'Excluir Notebook (2/10)' });

    removeTransaction.mockResolvedValueOnce({ deleted: 9 });
    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Notebook (2/10)' }));
    dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Esta e as próximas' }));
    await waitFor(() => expect(removeTransaction).toHaveBeenCalledWith('tx-inst', 'following'));
    expect(await screen.findByText('Lançamentos excluídos.')).toBeVisible();
    await screen.findByRole('button', { name: 'Excluir Notebook (2/10)' });

    removeTransaction.mockResolvedValueOnce({ deleted: 10 });
    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Notebook (2/10)' }));
    dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Todas' }));
    await waitFor(() => expect(removeTransaction).toHaveBeenCalledWith('tx-inst', 'all'));
    expect(await screen.findByText('Lançamentos excluídos.')).toBeVisible();
  });

  it('pede confirmação extra em fatura fechada antes de excluir (cancelar não chama API)', async () => {
    render(Invoices);
    await screen.findByText('Café');
    await fireEvent.change(screen.getByLabelText('Fatura'), { target: { value: 'inv-closed' } });
    await screen.findByText('TV fechada (1/6)');

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir TV fechada (1/6)' }));
    const scopeDialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(scopeDialog).getByRole('button', { name: 'Só esta' }));

    const closedDialog = await screen.findByRole('dialog', { name: 'Fatura fechada' });
    await fireEvent.click(within(closedDialog).getByRole('button', { name: 'Cancelar' }));
    await tick();
    expect(removeTransaction).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir TV fechada (1/6)' }));
    const scopeDialog2 = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(scopeDialog2).getByRole('button', { name: 'Só esta' }));
    const closedDialog2 = await screen.findByRole('dialog', { name: 'Fatura fechada' });
    await fireEvent.click(
      within(closedDialog2).getByRole('button', { name: 'Alterar mesmo assim' }),
    );

    await waitFor(() => expect(removeTransaction).toHaveBeenCalledWith('tx-closed-inst', 'this'));
    expect(await screen.findByText('Lançamento excluído.')).toBeVisible();
  });

  it('permite excluir estorno e não exibe botão de excluir para pagamento de fatura', async () => {
    render(Invoices);
    await screen.findByText('Pagamento fatura Ourocard');
    expect(screen.getByRole('button', { name: 'Excluir Estorno loja' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Excluir Pagamento fatura Ourocard' }),
    ).not.toBeInTheDocument();
  });

  it('mostra erro no modal se a API falhar ao excluir e mantém o modal aberto', async () => {
    removeTransaction.mockRejectedValueOnce(new Error('Falha de rede'));
    render(Invoices);
    await screen.findByText('Café');

    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Café' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Falha de rede');
    expect(dialog).toBeVisible();
  });

  it('fecha o modal e descarta retorno tardio se o usuário trocar de fatura', async () => {
    const slow = deferred<{ deleted: number }>();
    removeTransaction.mockReturnValueOnce(slow.promise);

    render(Invoices);
    await screen.findByText('Café');
    await fireEvent.click(screen.getByRole('button', { name: 'Excluir Café' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excluir lançamento' });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));

    await fireEvent.change(screen.getByLabelText('Fatura'), { target: { value: 'inv-closed' } });
    await screen.findByText('Jantar fechado');
    expect(screen.queryByRole('dialog', { name: 'Excluir lançamento' })).not.toBeInTheDocument();

    slow.resolve({ deleted: 1 });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await tick();
    expect(screen.queryByText('Lançamento excluído.')).not.toBeInTheDocument();
  });
});
