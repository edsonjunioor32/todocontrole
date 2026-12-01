import { act, fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardSummary } from '../src/lib/types.ts';
import Home from '../src/routes/Home.svelte';

const { loadSummary } = vi.hoisted(() => ({ loadSummary: vi.fn() }));

vi.mock('../src/lib/session.svelte.ts', () => ({ api: { summary: loadSummary } }));
vi.mock('../src/lib/refs.ts', () => ({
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
