import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import type { Transaction } from '../src/lib/types.ts';
import type { Refs } from '../src/lib/refs.ts';
import TransactionForm from '../src/routes/TransactionForm.svelte';

const refs: Refs = {
  accounts: [
    {
      id: 'acc1',
      name: 'Nubank conta',
      type: 'checking',
      openingBalanceCents: 0,
      color: null,
      archived: false,
    },
  ],
  cards: [
    {
      id: 'card1',
      name: 'Roxinho',
      brand: null,
      limitCents: 500000,
      closingDay: 5,
      dueDay: 12,
      paymentAccountId: null,
      color: null,
      archived: false,
    },
  ],
  categories: [
    {
      id: 'cat1',
      name: 'Mercado',
      parentId: null,
      kind: 'expense',
      icon: null,
      color: null,
      budgetAlerts: true,
    },
  ],
  people: [
    { id: 'me', name: 'Edson', isSelf: true, pixKey: null, defaultCardId: null },
    { id: 'ana', name: 'Ana', isSelf: false, pixKey: null, defaultCardId: null },
  ],
  self: { id: 'me', name: 'Edson', isSelf: true, pixKey: null, defaultCardId: null },
};

function setup(editing?: Transaction) {
  const create = vi
    .fn()
    .mockResolvedValue({ transactionIds: ['t1'], installmentGroupId: null, idempotent: false });
  const update = vi.fn();
  const onsaved = vi.fn();
  render(TransactionForm, { api: { transactions: { create, update } }, refs, editing, onsaved });
  return { create, update, onsaved };
}

describe('TransactionForm', () => {
  it('mostra a prévia da divisão "metade" calculada pelo core (resto ao titular)', async () => {
    setup();
    await userEvent.type(screen.getByLabelText('Valor (R$)'), '100,01');
    await userEvent.selectOptions(screen.getByLabelText('Modo de divisão'), 'half');
    await userEvent.selectOptions(screen.getByLabelText('Pessoa'), 'ana');
    const preview = within(screen.getByTestId('split-preview'));
    expect(preview.getByText('Ana').nextElementSibling).toHaveTextContent('R$ 50,00');
    expect(preview.getByText('Eu').nextElementSibling).toHaveTextContent('R$ 50,01');
  });

  it('aceita valor pt-BR com milhar e mostra parcelas com resto na 1ª', async () => {
    setup();
    await userEvent.type(screen.getByLabelText('Valor (R$)'), '1.000,00');
    const inst = screen.getByLabelText('Parcelas');
    await userEvent.clear(inst);
    await userEvent.type(inst, '3');
    const items = within(screen.getByTestId('installments-preview')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('R$ 333,34');
    expect(items[1]).toHaveTextContent('R$ 333,33');
    expect(items[2]).toHaveTextContent('R$ 333,33');
  });

  it('valores livres acima do total exibem erro na prévia e bloqueiam o envio', async () => {
    const { create } = setup();
    await userEvent.type(screen.getByLabelText('Descrição'), 'Jantar');
    await userEvent.type(screen.getByLabelText('Valor (R$)'), '50');
    await userEvent.selectOptions(screen.getByLabelText('Modo de divisão'), 'custom');
    await userEvent.type(screen.getByLabelText('Valor de Ana (R$)'), '60');
    expect(screen.getByTestId('split-preview')).toHaveTextContent(
      'A soma da divisão passa do total',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Lançar' }));
    expect(create).not.toHaveBeenCalled();
  });

  it('envia centavos inteiros, cartão, parcelas e splits percentuais para a API', async () => {
    const { create, onsaved } = setup();
    await userEvent.type(screen.getByLabelText('Descrição'), 'Mercado do mês');
    await userEvent.type(screen.getByLabelText('Valor (R$)'), '23,90');
    await userEvent.selectOptions(screen.getByLabelText('Categoria'), 'cat1');
    await userEvent.selectOptions(screen.getByLabelText('Modo de divisão'), 'percent');
    await userEvent.selectOptions(screen.getByLabelText('Pessoa'), 'ana');
    await userEvent.type(screen.getByLabelText('Percentual da pessoa (%)'), '30');
    const preview = within(screen.getByTestId('split-preview'));
    expect(preview.getByText('Ana').nextElementSibling).toHaveTextContent('R$ 7,17');
    expect(preview.getByText('Eu').nextElementSibling).toHaveTextContent('R$ 16,73');
    await userEvent.click(screen.getByRole('button', { name: 'Lançar' }));
    expect(create).toHaveBeenCalledOnce();
    const body = create.mock.calls[0]![0];
    expect(body).toMatchObject({
      type: 'expense',
      description: 'Mercado do mês',
      amountCents: 2390,
      cardId: 'card1',
      accountId: null,
      categoryId: 'cat1',
      installments: 1,
      splits: [{ personId: 'ana', percent: 30 }],
    });
    expect(typeof body.clientId).toBe('string');
    expect(onsaved).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    'trata a confirmação de edição em fatura fechada (%s)',
    async (confirmed) => {
      const { update, onsaved } = setup({
        id: 't1',
        type: 'expense',
        description: 'Mercado',
        amountCents: 2390,
        date: '2026-11-15',
        accountId: null,
        cardId: 'card1',
        invoiceId: 'inv1',
        categoryId: 'cat1',
        status: 'paid',
        installmentGroupId: null,
        installmentNumber: null,
        installmentCount: null,
        source: 'manual',
        note: null,
        splits: [],
      });
      update
        .mockRejectedValueOnce(
          new ApiError(409, 'invoice_closed', { error: 'invoice_closed', invoiceIds: ['inv1'] }),
        )
        .mockResolvedValueOnce({});
      const description = screen.getByLabelText('Descrição');
      await userEvent.clear(description);
      await userEvent.type(description, 'Mercado do mês');
      await userEvent.click(screen.getByRole('button', { name: /Salvar/ }));

      const dialog = within(await screen.findByRole('dialog', { name: 'Fatura fechada' }));
      expect(update).toHaveBeenCalledOnce();
      expect(onsaved).not.toHaveBeenCalled();
      const originalPatch = update.mock.calls[0]![1];
      expect(originalPatch.description).toBe('Mercado do mês');
      expect(originalPatch).not.toHaveProperty('confirmClosedInvoices');

      await userEvent.click(
        dialog.getByRole('button', { name: confirmed ? 'Alterar mesmo assim' : 'Cancelar' }),
      );
      expect(screen.queryByRole('dialog', { name: 'Fatura fechada' })).not.toBeInTheDocument();
      if (confirmed) {
        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenLastCalledWith(
          't1',
          { ...originalPatch, confirmClosedInvoices: true },
          undefined,
        );
        expect(onsaved).toHaveBeenCalledOnce();
      } else {
        expect(update).toHaveBeenCalledOnce();
        expect(onsaved).not.toHaveBeenCalled();
        expect(description).toHaveValue('Mercado do mês');
        expect(screen.getByRole('button', { name: /Salvar/ })).toBeEnabled();
      }
    },
  );
});
