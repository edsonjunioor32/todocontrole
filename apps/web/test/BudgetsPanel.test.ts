import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/lib/api.ts';
import type { BudgetStatusRow } from '../src/lib/types.ts';
import BudgetsPanel from '../src/routes/planning/BudgetsPanel.svelte';
import { refs } from './fixtures.ts';

const row = (over: Partial<BudgetStatusRow>): BudgetStatusRow => ({
  budgetId: 'b1',
  categoryId: 'cat1',
  categoryName: 'Mercado',
  month: '2026-11',
  limitCents: 100000,
  spentCents: 50000,
  remainingCents: 50000,
  percent: 50,
  level: 'ok',
  ...over,
});

function setup(rows: BudgetStatusRow[]) {
  const status = vi.fn().mockResolvedValue(rows);
  const create = vi.fn().mockResolvedValue({});
  const api = { budgets: { status, create, update: vi.fn(), remove: vi.fn() } } as unknown as Api;
  render(BudgetsPanel, { api, refs, month: '2026-11' });
  return { status, create };
}

describe('Orçamentos (status)', () => {
  it('mostra barras ok / aviso / estourado com valores acessíveis', async () => {
    const { status } = setup([
      row({
        budgetId: 'b2',
        categoryId: 'cat2',
        categoryName: 'Lazer',
        percent: 130,
        level: 'exceeded',
        spentCents: 130000,
        remainingCents: -30000,
      }),
      row({ budgetId: 'b3', categoryName: 'Farmácia', percent: 85, level: 'warning' }),
      row({}),
    ]);
    expect(status).toHaveBeenCalledWith('2026-11');
    const meters = await screen.findAllByRole('meter');
    expect(meters).toHaveLength(3);
    expect(meters[0]).toHaveAttribute('aria-valuetext', '130% — Estourado');
    expect(meters[1]).toHaveAttribute('aria-valuetext', '85% — Atenção');
    expect(meters[2]).toHaveAttribute('aria-valuetext', '50% — Dentro do orçamento');
    const list = screen.getByRole('list', { name: 'Status dos orçamentos' });
    expect(within(list).getByText(/Excedeu/)).toHaveTextContent('Excedeu R$ 300,00');
  });

  it('estado vazio e criação de orçamento em categoria livre', async () => {
    const user = userEvent.setup();
    const { create, status } = setup([]);
    expect(await screen.findByText('Nenhum orçamento para este mês.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Categoria'), 'cat2');
    await user.type(screen.getByLabelText('Limite (R$)'), '250,00');
    await user.click(screen.getByRole('button', { name: 'Criar orçamento' }));
    expect(create).toHaveBeenCalledWith({
      categoryId: 'cat2',
      month: '2026-11',
      limitCents: 25000,
    });
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('erro de carregamento mostra alerta com nova tentativa', async () => {
    const status = vi.fn().mockRejectedValue(new Error('Sem conexão com o servidor'));
    const api = { budgets: { status } } as unknown as Api;
    render(BudgetsPanel, { api, refs, month: '2026-11' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão com o servidor');
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });
});
