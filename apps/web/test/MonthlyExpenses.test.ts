import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MonthlyExpenseItem, MonthlyExpenseSummary } from '@todocontrole/core';
import { ApiError } from '../src/lib/api.ts';
import type { Person } from '../src/lib/types.ts';

const mocks = vi.hoisted(() => ({
  monthlyExpenses: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
}));

vi.mock('../src/lib/session.svelte.ts', () => ({
  api: {
    monthlyExpenses: mocks.monthlyExpenses,
    transactions: { update: mocks.update, get: mocks.get },
  },
}));

const person = (id: string, name: string, isSelf = false) =>
  ({ id, name, isSelf }) as unknown as Person;
const self = person('p-self', 'Edson', true);
const ana = person('p-ana', 'Ana');
const bia = person('p-bia', 'Bia');

vi.mock('../src/lib/refs.ts', async (orig) => {
  const actual = await orig<typeof import('../src/lib/refs.ts')>();
  return {
    ...actual,
    loadRefs: vi.fn(async () => ({
      accounts: [],
      cards: [{ id: 'card1', name: 'Roxinho' }],
      categories: [],
      people: [self, ana, bia],
      self,
    })),
  };
});

const { default: MonthlyExpenses } = await import('../src/routes/MonthlyExpenses.svelte');

function item(over: Partial<MonthlyExpenseItem> = {}): MonthlyExpenseItem {
  return {
    id: 't1',
    description: 'Mercado',
    amountCents: 10000,
    date: '2026-12-02',
    type: 'expense',
    status: 'paid',
    categoryId: null,
    accountId: null,
    cardId: 'card1',
    invoiceId: 'inv1',
    installmentNumber: null,
    installmentCount: null,
    selfShareCents: null,
    signedCents: 10000,
    selfCents: 10000,
    shares: [{ personId: 'p-self', amountCents: 10000 }],
    ...over,
  };
}

function summary(items: MonthlyExpenseItem[]): MonthlyExpenseSummary {
  const total = items.reduce((n, i) => n + i.signedCents, 0);
  return {
    month: '2026-12',
    totalCents: total,
    selfCents: total,
    payableCents: total,
    groups: [
      {
        key: 'card1',
        source: 'card',
        cardId: 'card1',
        accountId: null,
        invoiceId: 'inv1',
        invoiceStatus: 'open',
        invoiceDueDate: null,
        totalCents: total,
        selfCents: total,
        payableCents: total,
        items,
      },
    ],
  };
}

const ownerSelect = () => screen.getByRole('combobox', { name: 'Responsável por Mercado' });
const responsibleList = () =>
  screen.getByRole('heading', { name: 'Por responsável' }).closest('section')!;

beforeEach(() => {
  mocks.monthlyExpenses.mockReset();
  mocks.update.mockReset();
  mocks.get.mockReset();
});

describe('Despesas do mês — responsável', () => {
  it('troca o responsável, chama PATCH e atualiza linha e totais', async () => {
    const before = summary([item()]);
    const after = summary([item({ shares: [{ personId: 'p-ana', amountCents: 10000 }] })]);
    mocks.monthlyExpenses.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    mocks.update.mockResolvedValue({});
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');

    expect(await screen.findByText(/Responsável salvo/)).toBeInTheDocument();
    expect(mocks.update).toHaveBeenCalledWith(
      't1',
      { splits: [{ personId: 'p-ana', percent: 100 }] },
      undefined,
    );
    expect(ownerSelect()).toHaveValue('p-ana');
    // a confirmação só aparece com os totais já recarregados
    expect(within(responsibleList()).getByText('Ana')).toBeInTheDocument();
    expect(within(responsibleList()).queryByText('Você')).not.toBeInTheDocument();
  });

  it('item parcelado pergunta o escopo e envia scope', async () => {
    const parcelado = item({ installmentNumber: 2, installmentCount: 5 });
    mocks.monthlyExpenses.mockResolvedValue(summary([parcelado]));
    mocks.update.mockResolvedValue({});
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');

    expect(mocks.update).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: 'Esta e as próximas' }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        't1',
        { splits: [{ personId: 'p-ana', percent: 100 }] },
        'following',
      ),
    );
  });

  it('409 invoice_closed pede confirmação e reenvia com confirmClosedInvoices', async () => {
    mocks.monthlyExpenses.mockResolvedValue(summary([item()]));
    mocks.update
      .mockRejectedValueOnce(
        new ApiError(409, 'invoice_closed', { error: 'invoice_closed', invoiceIds: ['inv1'] }),
      )
      .mockResolvedValueOnce({});
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');

    expect(await screen.findByText(/fatura já fechada\/paga/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Alterar mesmo assim' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    expect(mocks.update).toHaveBeenLastCalledWith(
      't1',
      { splits: [{ personId: 'p-ana', percent: 100 }], confirmClosedInvoices: true },
      undefined,
    );
    expect(await screen.findByText(/Responsável salvo/)).toBeInTheDocument();
  });

  it('cancelar a confirmação de fatura fechada não altera nada', async () => {
    mocks.monthlyExpenses.mockResolvedValue(summary([item()]));
    mocks.update.mockRejectedValueOnce(
      new ApiError(409, 'invoice_closed', { error: 'invoice_closed', invoiceIds: ['inv1'] }),
    );
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));

    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(ownerSelect()).toHaveValue('p-self');
    expect(screen.queryByText(/Responsável salvo/)).not.toBeInTheDocument();
  });

  it('erro da API mostra mensagem e mantém o valor antigo sem "salvo"', async () => {
    mocks.monthlyExpenses.mockResolvedValue(summary([item()]));
    mocks.update.mockRejectedValueOnce(new ApiError(500, 'Falhou geral'));
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');

    expect(await screen.findByRole('alert')).toHaveTextContent('Falhou geral');
    expect(ownerSelect()).toHaveValue('p-self');
    expect(screen.queryByText(/Responsável salvo/)).not.toBeInTheDocument();
  });

  it('falha no recarregamento não apaga o sucesso do PATCH', async () => {
    mocks.monthlyExpenses
      .mockResolvedValueOnce(summary([item()]))
      .mockRejectedValueOnce(new ApiError(500, 'fora do ar'));
    mocks.update.mockResolvedValue({});
    render(MonthlyExpenses);
    await userEvent.selectOptions(await screen.findByLabelText('Responsável por Mercado'), 'p-ana');
    expect(await screen.findByText(/Responsável salvo/)).toBeInTheDocument();
    expect(screen.getByText(/não foi possível atualizar os totais/)).toBeInTheDocument();
  });

  it('usa os shares reais e não agrupa terceiros distintos', async () => {
    const dividido = item({
      selfCents: 4000,
      shares: [
        { personId: 'p-self', amountCents: 4000 },
        { personId: 'p-ana', amountCents: 3000 },
        { personId: 'p-bia', amountCents: 3000 },
      ],
    });
    mocks.monthlyExpenses.mockResolvedValue(summary([dividido]));
    render(MonthlyExpenses);
    const list = await waitFor(() => responsibleList());
    expect(within(list).getByText('Ana')).toBeInTheDocument();
    expect(within(list).getByText('Bia')).toBeInTheDocument();
    expect(within(list).queryByText('Responsável não identificado')).not.toBeInTheDocument();
  });

  it('rejeita no cliente divisão cuja soma difere do total', async () => {
    const dividido = item({
      shares: [
        { personId: 'p-self', amountCents: 5000 },
        { personId: 'p-ana', amountCents: 5000 },
      ],
    });
    mocks.monthlyExpenses.mockResolvedValue(summary([dividido]));
    render(MonthlyExpenses);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar divisão de Mercado' }));
    const ana = screen.getByLabelText('Valor de Ana');
    await userEvent.clear(ana);
    await userEvent.type(ana, '20,00');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar divisão' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/soma/i);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('salva divisão válida em centavos', async () => {
    const dividido = item({
      shares: [
        { personId: 'p-self', amountCents: 5000 },
        { personId: 'p-ana', amountCents: 5000 },
      ],
    });
    mocks.monthlyExpenses.mockResolvedValue(summary([dividido]));
    mocks.update.mockResolvedValue({});
    render(MonthlyExpenses);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar divisão de Mercado' }));
    const ana = screen.getByLabelText('Valor de Ana');
    const eu = screen.getByLabelText('Valor de Você');
    await userEvent.clear(ana);
    await userEvent.type(ana, '30,00');
    await userEvent.clear(eu);
    await userEvent.type(eu, '70,00');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar divisão' }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        't1',
        {
          splits: [
            { personId: 'p-self', amountCents: 7000 },
            { personId: 'p-ana', amountCents: 3000 },
          ],
        },
        undefined,
      ),
    );
  });
});
