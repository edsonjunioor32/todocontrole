import { act, fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatBRL } from '../src/lib/format.ts';
import type { DashboardSummary } from '../src/lib/types.ts';
import Home from '../src/routes/Home.svelte';

const { loadSummary, drilldown } = vi.hoisted(() => ({
  loadSummary: vi.fn(),
  drilldown: vi.fn(),
}));

vi.mock('../src/lib/session.svelte.ts', () => ({
  api: { summary: loadSummary, reports: { drilldown } },
}));
vi.mock('../src/lib/refs.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/refs.ts')>()),
  loadRefs: async () => ({
    self: { id: 'self' },
    accounts: [],
    cards: [],
    categories: [],
    people: [],
  }),
}));
vi.mock('../src/lib/format.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/format.ts')>()),
  currentMonth: () => '2026-12',
}));

function summary(month: string): DashboardSummary {
  return {
    month,
    accounts: [],
    selfSpendCents: 0,
    openInvoices: [],
    openInvoicesTotal: { totalCents: 0, ownerCents: 0, thirdPartyCents: 0 },
    duePerPerson: [],
    nextMonth: { month, totalCents: 0, ownerCents: 0, receivableCents: 0 },
  };
}

describe('navegação por mês na Visão Geral', () => {
  beforeEach(() => {
    loadSummary.mockReset();
    loadSummary.mockImplementation(async (month: string) => summary(month));
  });

  it('avança e retrocede entre dezembro e janeiro e aceita seleção direta', async () => {
    const user = userEvent.setup();
    render(Home);
    const calendar = screen.getByLabelText('Mês de referência');

    expect(calendar).toHaveValue('2026-12');
    await user.click(screen.getByRole('button', { name: 'Próximo mês' }));
    expect(calendar).toHaveValue('2027-01');
    await user.click(screen.getByRole('button', { name: 'Mês anterior' }));
    expect(calendar).toHaveValue('2026-12');
    await fireEvent.change(calendar, { target: { value: '2028-02' } });
    expect(calendar).toHaveValue('2028-02');
    expect(loadSummary.mock.calls).toEqual([['2026-12'], ['2027-01'], ['2026-12'], ['2028-02']]);

    await fireEvent.change(calendar, { target: { value: '' } });
    expect(calendar).toHaveValue('2028-02');
    expect(loadSummary).toHaveBeenCalledTimes(4);
  });

  it('mantém o resumo do mês selecionado quando uma resposta antiga chega depois', async () => {
    let resolveJanuary!: (value: DashboardSummary) => void;
    loadSummary.mockImplementationOnce(async (month: string) => summary(month));
    loadSummary.mockImplementationOnce(
      () => new Promise<DashboardSummary>((resolve) => (resolveJanuary = resolve)),
    );

    const user = userEvent.setup();
    render(Home);
    const next = screen.getByRole('button', { name: 'Próximo mês' });
    await user.click(next);
    await user.click(next);
    expect(await screen.findByText('Previsão para fev/2027')).toBeVisible();

    await act(() => resolveJanuary(summary('2027-01')));
    expect(screen.queryByText('Previsão para jan/2027')).toBeNull();
    expect(screen.getByText('Previsão para fev/2027')).toBeVisible();
  });
});

it('detalha as despesas com os mesmos valores da parte do titular exibida no cartão', async () => {
  const user = userEvent.setup();
  loadSummary.mockResolvedValue({ ...summary('2026-12'), selfSpendCents: 5500 });
  drilldown.mockResolvedValue([
    {
      id: 'expense',
      type: 'expense',
      date: '2026-10-10',
      description: 'Compra dividida',
      amountCents: 12000,
      splits: [
        { personId: 'self', amountCents: 6000 },
        { personId: 'other', amountCents: 6000 },
      ],
    },
    {
      id: 'refund',
      type: 'refund',
      date: '2026-11-02',
      description: 'Estorno dividido',
      amountCents: 2000,
      splits: [
        { personId: 'self', amountCents: -1000 },
        { personId: 'other', amountCents: -1000 },
      ],
    },
    {
      id: 'legacy',
      type: 'expense',
      date: '2026-12-04',
      description: 'Compra sem divisão',
      amountCents: 500,
      splits: [],
    },
    {
      id: 'income',
      type: 'income',
      date: '2026-12-05',
      description: 'Salário',
      amountCents: 50000,
      splits: [{ personId: 'self', amountCents: 50000 }],
    },
  ]);
  render(Home);

  const card = await screen.findByRole('button', { name: /Despesas do Mês/ });
  expect(card).toHaveTextContent(formatBRL(5500));
  await user.click(card);

  const detail = within(await screen.findByRole('dialog'));
  expect(drilldown).toHaveBeenCalledWith({
    from: '2026-12-01',
    to: '2026-12-31',
    groupBy: 'person',
    key: 'self',
  });
  const list = await detail.findByRole('list', { name: 'Lançamentos que compõem o valor' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  expect(detail.getByText(/lançamento\(s\) · saldo/)).toHaveTextContent(formatBRL(-5500));
  expect(detail.getByText('Compra dividida').closest('li')).toHaveTextContent(formatBRL(-6000));
  expect(detail.getByText('Estorno dividido').closest('li')).toHaveTextContent(formatBRL(1000));
  expect(detail.queryByText('Salário')).toBeNull();
});

it('leva o cartão de recebíveis ao detalhamento dos valores a receber', async () => {
  const user = userEvent.setup();
  loadSummary.mockResolvedValue({
    ...summary('2026-12'),
    duePerPerson: [
      {
        personId: 'other',
        name: 'Ana',
        totalCents: 5000,
        receivablesCents: 3000,
        openInvoicesCents: 2000,
      },
    ],
  });
  render(Home);

  const card = await screen.findByRole('button', { name: /Entradas e Recebíveis/ });
  expect(card).toHaveTextContent(formatBRL(5000));
  await user.click(card);

  const details = screen.getByRole('region', { name: 'Quanto Cada Pessoa Deve' });
  expect(details).toHaveFocus();
  expect(within(details).getByRole('button', { name: /Ana/ })).toHaveTextContent(formatBRL(5000));
});
