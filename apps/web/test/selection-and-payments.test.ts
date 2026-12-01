import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceDetail, InvoiceSummary, Transaction } from '../src/lib/types.ts';
import Invoices from '../src/routes/Invoices.svelte';
import People from '../src/routes/People.svelte';
import Transactions from '../src/routes/Transactions.svelte';

const { billing, getInvoice, listInvoices, listTransactions, payInvoice, payReceivable, close } =
  vi.hoisted(() => ({
    billing: vi.fn(),
    getInvoice: vi.fn(),
    listInvoices: vi.fn(),
    listTransactions: vi.fn(),
    payInvoice: vi.fn(),
    payReceivable: vi.fn(),
    close: vi.fn(),
  }));

vi.mock('../src/lib/format.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/format.ts')>()),
  currentMonth: () => '2026-03',
}));

vi.mock('../src/lib/session.svelte.ts', () => ({
  api: {
    accounts: { list: async () => [{ id: 'account', name: 'Conta principal' }] },
    cards: {
      list: async () => [
        { id: 'a', name: 'Cartão A' },
        { id: 'b', name: 'Cartão B' },
      ],
    },
    categories: { list: async () => [] },
    people: {
      list: async () => [
        { id: 'self', name: 'Titular', isSelf: true },
        { id: 'ana', name: 'Ana' },
        { id: 'bia', name: 'Bia' },
      ],
    },
    invoices: { billing, close, get: getInvoice, list: listInvoices, pay: payInvoice },
    transactions: { list: listTransactions },
    receivables: {
      list: async () => [
        {
          id: 'receivable',
          personId: 'ana',
          amountCents: 1200,
          receivedCents: 0,
          status: 'pending',
        },
      ],
      pay: payReceivable,
    },
  },
}));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushResponses() {
  // Aguarda as continuações de Promise.all e a atualização do DOM após resolver a API.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await tick();
}

function transaction(description: string): Transaction {
  return {
    id: description,
    description,
    type: 'expense',
    amountCents: 1200,
    date: '2026-02-10',
    accountId: 'account',
    cardId: null,
    invoiceId: null,
    categoryId: null,
    status: 'paid',
    installmentGroupId: null,
    installmentNumber: null,
    installmentCount: null,
    source: 'web',
    note: null,
    splits: [],
  };
}

function invoice(id: string, cardId = 'a', referenceMonth = '2026-02'): InvoiceDetail {
  return {
    invoice: {
      id,
      cardId,
      referenceMonth,
      closingDate: `${referenceMonth}-08`,
      dueDate: `${referenceMonth}-15`,
      status: 'open',
      manualOverride: false,
      carriedBalanceCents: 0,
    },
    status: 'open',
    totalCents: 1200,
    paidCents: 0,
    payableCents: 1200,
    ownerCents: 400,
    byPerson: ['self', 'ana', 'bia'].map((personId) => ({ personId, amountCents: 400 })),
    limitAvailableCents: 10000,
    daysToClosing: 2,
    daysToDue: 9,
    items: [transaction(`Compra ${id}`)],
  };
}

const first = invoice('a1');
const second = invoice('a2', 'a', '2026-03');
const otherCard = invoice('b1', 'b');

async function chooseInvoice(id: string) {
  await fireEvent.change(screen.getByLabelText('Fatura'), { target: { value: id } });
}

beforeEach(() => {
  vi.resetAllMocks();
  listTransactions.mockResolvedValue([]);
  listInvoices.mockImplementation(async (cardId) => {
    if (cardId === 'a') return [first, second];
    if (cardId === 'b') return [otherCard];
    return [];
  });
  getInvoice.mockImplementation(async (id) =>
    [first, second, otherCard].find((item) => item.invoice.id === id),
  );
});

describe('seleção em Faturas', () => {
  it('aguarda a lista do cartão vigente quando a anterior termina primeiro', async () => {
    const oldList = deferred<InvoiceSummary[]>();
    const newList = deferred<InvoiceSummary[]>();
    listInvoices.mockImplementation((cardId) =>
      cardId === 'a' ? oldList.promise : newList.promise,
    );
    render(Invoices);
    await fireEvent.change(await screen.findByLabelText('Cartão'), { target: { value: 'b' } });
    expect(listInvoices).toHaveBeenLastCalledWith('b');

    oldList.resolve([first]);
    await flushResponses();
    expect(screen.queryByText('Carregando…')).toBeVisible();
    expect(screen.queryByText('Compra a1')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Fatura')).toBeDisabled();

    newList.resolve([otherCard]);
    expect(await screen.findByText('Compra b1')).toBeVisible();
  });

  it('preserva a lista do cartão vigente quando a anterior falha depois', async () => {
    const oldList = deferred<InvoiceSummary[]>();
    listInvoices.mockImplementation((cardId) => (cardId === 'a' ? oldList.promise : [otherCard]));
    render(Invoices);
    await fireEvent.change(await screen.findByLabelText('Cartão'), { target: { value: 'b' } });
    expect(await screen.findByText('Compra b1')).toBeVisible();

    oldList.reject(new Error('Falha do cartão A'));
    await flushResponses();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Compra b1')).toBeVisible();
  });

  it('ignora o detalhe antigo mesmo ao voltar para a mesma fatura', async () => {
    render(Invoices);
    await screen.findByText('Compra a2');
    const stale = deferred<InvoiceDetail>();
    getInvoice.mockReturnValueOnce(stale.promise);
    await chooseInvoice('a1');
    await chooseInvoice('a2');
    await screen.findByText('Compra a2');
    await chooseInvoice('a1');
    await screen.findByText('Compra a1');

    stale.resolve({ ...first, items: [transaction('Compra desatualizada')] });
    await flushResponses();
    expect(screen.getByText('Compra a1')).toBeVisible();
    expect(screen.queryByText('Compra desatualizada')).not.toBeInTheDocument();
  });

  it('oculta ações enquanto o detalhe vigente carrega ou falha', async () => {
    render(Invoices);
    await screen.findByText('Compra a2');
    const request = deferred<InvoiceDetail>();
    getInvoice.mockReturnValueOnce(request.promise);
    await chooseInvoice('a1');
    expect(screen.queryByRole('button', { name: 'Pagar' })).not.toBeInTheDocument();

    request.reject(new Error('Falha da fatura vigente'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha da fatura vigente');
    expect(screen.queryByRole('button', { name: 'Pagar' })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Compra a1')).toBeVisible();
  });

  it('ignora cobrança da pessoa anterior e cobrança de outra fatura', async () => {
    const ana = deferred<{ text: string }>();
    const previousInvoice = deferred<{ text: string }>();
    billing.mockReturnValueOnce(ana.promise).mockResolvedValueOnce({ text: 'Resumo Bia' });
    billing.mockReturnValueOnce(previousInvoice.promise);
    render(Invoices);
    await screen.findByText('Compra a2');
    await fireEvent.click(screen.getByRole('button', { name: 'Cobrança de Ana' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Cobrança de Bia' }));
    expect(await screen.findByDisplayValue('Resumo Bia')).toBeVisible();
    ana.resolve({ text: 'Resumo antigo Ana' });
    await flushResponses();
    expect(screen.queryByDisplayValue('Resumo Bia')).toBeVisible();

    await fireEvent.click(screen.getByRole('button', { name: 'Cobrança de Ana' }));
    await chooseInvoice('a1');
    await screen.findByText('Compra a1');
    previousInvoice.reject(new Error('Cobrança da fatura anterior'));
    await flushResponses();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copiar resumo' })).not.toBeInTheDocument();
  });

  it('descarta o retorno de ação iniciada na fatura anterior', async () => {
    const pending = deferred<void>();
    close.mockReturnValueOnce(pending.promise);
    render(Invoices);
    await screen.findByText('Compra a2');
    await fireEvent.click(screen.getByRole('button', { name: 'Fechar fatura' }));
    expect(close).toHaveBeenCalledWith('a2');
    await chooseInvoice('a1');
    await screen.findByText('Compra a1');
    listInvoices.mockClear();
    getInvoice.mockClear();

    pending.resolve();
    await flushResponses();
    expect(screen.queryByText('Fatura fechada e recebíveis gerados.')).not.toBeInTheDocument();
    expect(listInvoices).not.toHaveBeenCalled();
    expect(getInvoice).not.toHaveBeenCalled();
  });
});

describe('seleção em Transações', () => {
  async function chooseMonth(value: string) {
    await fireEvent.input(screen.getByLabelText('Mês de referência'), { target: { value } });
  }

  it('mantém o carregamento do mês vigente quando a busca anterior termina', async () => {
    const oldMonth = deferred<Transaction[]>();
    const newMonth = deferred<Transaction[]>();
    listTransactions.mockReturnValueOnce(oldMonth.promise).mockReturnValueOnce(newMonth.promise);
    render(Transactions);
    await chooseMonth('2025-05');
    expect(listTransactions).toHaveBeenLastCalledWith({ month: '2025-05', cardId: undefined });

    oldMonth.resolve([transaction('Compra do mês antigo')]);
    await flushResponses();
    expect(screen.queryByText('Carregando…')).toBeVisible();
    expect(screen.queryByText('Compra do mês antigo')).not.toBeInTheDocument();

    newMonth.resolve([transaction('Compra do mês vigente')]);
    expect(await screen.findByText('Compra do mês vigente')).toBeVisible();
  });

  it('preserva os dados do filtro vigente após erro tardio de outro mês ou cartão', async () => {
    const oldMonth = deferred<Transaction[]>();
    const oldCard = deferred<Transaction[]>();
    listTransactions.mockReturnValueOnce(oldMonth.promise).mockReturnValueOnce(oldCard.promise);
    listTransactions.mockResolvedValueOnce([transaction('Compra filtrada')]);
    render(Transactions);
    await chooseMonth('2025-05');
    // As opções de cartão ficam disponíveis depois que os cadastros carregam.
    oldCard.resolve([]);
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Cartão B' })).toBeInTheDocument(),
    );
    await fireEvent.change(screen.getByLabelText('Cartão'), { target: { value: 'b' } });
    expect(listTransactions).toHaveBeenLastCalledWith({ month: '2025-05', cardId: 'b' });
    expect(await screen.findByText('Compra filtrada')).toBeVisible();

    oldMonth.reject(new Error('Falha do mês antigo'));
    await flushResponses();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Compra filtrada')).toBeVisible();
  });
});

describe.each([
  {
    name: 'Faturas',
    component: Invoices,
    pay: payInvoice,
    beforePay: async () => screen.findByRole('button', { name: 'Pagar' }),
    success: 'Pagamento registrado.',
  },
  {
    name: 'Recebíveis',
    component: People,
    pay: payReceivable,
    beforePay: async () => {
      await fireEvent.click(await screen.findByRole('button', { name: 'Registrar recebimento' }));
      return screen.findByRole('button', { name: 'Confirmar' });
    },
    success: 'Recebimento registrado.',
  },
])('$name', ({ component, pay, beforePay, success }) => {
  it('bloqueia duplo envio e mantém a chave ao repetir após uma falha', async () => {
    // Exercita o fallback usado quando randomUUID não está disponível.
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', {});
    try {
      const firstAttempt = deferred<unknown>();
      pay.mockReturnValueOnce(firstAttempt.promise).mockResolvedValueOnce({});
      render(component);
      const button = await beforePay();
      const form = button.closest('form')!;
      await fireEvent.submit(form);
      await fireEvent.submit(form);
      expect(pay).toHaveBeenCalledOnce();
      expect(button).toBeDisabled();

      firstAttempt.reject(new Error('Conexão interrompida'));
      await waitFor(() => expect(button).toBeEnabled());
      await fireEvent.submit(form);
      expect(await screen.findByText(success)).toBeVisible();
      expect(pay).toHaveBeenCalledTimes(2);
      expect(pay.mock.calls[0]![2]).toEqual(expect.any(String));
      expect(pay.mock.calls[1]).toEqual(pay.mock.calls[0]);
    } finally {
      vi.stubGlobal('crypto', originalCrypto);
      vi.unstubAllGlobals();
    }
  });

  it('gera uma chave diferente quando o valor da operação muda', async () => {
    pay.mockRejectedValueOnce(new Error('Conexão interrompida')).mockResolvedValueOnce({});
    render(component);
    const button = await beforePay();
    const form = button.closest('form')!;
    await fireEvent.submit(form);
    await waitFor(() => expect(button).toBeEnabled());
    await fireEvent.input(screen.getByLabelText('Valor (R$)'), { target: { value: '5,00' } });
    await fireEvent.submit(form);

    expect(await screen.findByText(success)).toBeVisible();
    expect(pay.mock.calls[1]![1]).toMatchObject({ amountCents: 500 });
    expect(pay.mock.calls[0]![2]).not.toBe(pay.mock.calls[1]![2]);
  });
});
