import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import App from '../src/App.svelte';
import { router } from '../src/lib/router.svelte.ts';
import type { ReportSummary } from '../src/lib/types.ts';

const { aliases, summary } = vi.hoisted(() => ({ aliases: vi.fn(), summary: vi.fn() }));

vi.mock('../src/routes/MonthlyExpenses.svelte', () => {
  throw new Error('Módulo indisponível');
});

vi.mock('../src/lib/session.svelte.ts', () => ({
  session: { loggedIn: true },
  api: {
    aliases: { list: aliases },
    reports: { summary },
    accounts: { list: async () => [] },
    cards: { list: async () => [] },
    categories: { list: async () => [] },
    people: { list: async () => [{ isSelf: true }] },
  },
}));

const totals = {
  expenseCents: 12000,
  refundCents: 0,
  netExpenseCents: 12000,
  incomeCents: 0,
  selfExpenseCents: 12000,
  thirdPartyExpenseCents: 0,
  count: 1,
};

it.each([
  ['reports', 'Relatórios & Analytics', 'Ranking de Despesas por Categoria'],
  ['charts', 'Gráficos', 'Despesas por categoria'],
] as const)('abre %s imediatamente e recupera após falha da API', async (route, title, result) => {
  summary.mockReset();
  summary
    .mockRejectedValueOnce(new Error('API indisponível'))
    .mockImplementation(async (query): Promise<ReportSummary> => ({
      ...query,
      totals,
      groups: [{ ...totals, key: 'mercado', label: 'Mercado' }],
    }));

  router.go('settings');
  render(App);
  flushSync(() => router.go(route));

  const main = within(screen.getByRole('main'));
  expect(main.getByRole('heading', { name: title })).toBeVisible();
  expect(main.getByRole('status')).toHaveTextContent('Carregando');
  expect(await main.findByRole('alert')).toHaveTextContent('API indisponível');

  await fireEvent.click(main.getByRole('button', { name: 'Tentar de novo' }));
  expect(await main.findByRole('heading', { name: result })).toBeVisible();
  expect(summary).toHaveBeenCalledTimes(2);
});

it('abre Contas e Cartões imediatamente e recupera após falha da API', async () => {
  aliases.mockRejectedValueOnce(new Error('API indisponível')).mockResolvedValueOnce([]);

  router.go('settings');
  render(App);
  flushSync(() => router.go('registry'));

  const main = within(screen.getByRole('main'));
  expect(main.getByRole('heading', { name: 'Contas e Cartões' })).toBeVisible();
  expect(main.getByRole('status')).toHaveTextContent('Carregando');
  expect(await main.findByRole('alert')).toHaveTextContent('API indisponível');

  await fireEvent.click(main.getByRole('button', { name: 'Tentar de novo' }));
  expect(await main.findByRole('heading', { name: 'Contas cadastradas' })).toBeVisible();
  expect(aliases).toHaveBeenCalledTimes(2);
});

it('mostra como recuperar Despesas do mês quando o módulo falha', async () => {
  router.go('settings');
  render(App);
  flushSync(() => router.go('monthly'));

  const main = within(screen.getByRole('main'));
  expect(main.getByRole('status')).toHaveTextContent('Carregando');
  expect(await main.findByRole('alert')).toHaveTextContent(
    'Não foi possível abrir Despesas do mês',
  );
  expect(main.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
});
