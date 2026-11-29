<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import Status from '../components/Status.svelte';
  import Icon from '../components/Icon.svelte';
  import { untrack } from 'svelte';
  import { api } from '../lib/session.svelte.ts';
  import {
    currentMonth,
    errorMessage,
    formatBRL,
    formatDate,
    formatMonth,
    INVOICE_STATUS_LABEL,
  } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { Account, Card, InvoiceDetail, Transaction } from '../lib/types.ts';

  type ExpenseItem = {
    id: string;
    description: string;
    amountCents: number;
    date: string;
    type: Transaction['type'];
    status: Transaction['status'];
    categoryId: string | null;
    card: Card | null;
    account: Account | null;
    invoice: InvoiceDetail['invoice'] | null;
    installmentNumber: number | null;
    installmentCount: number | null;
  };

  type ExpenseGroup = {
    key: string;
    label: string;
    source: 'card' | 'account';
    card: Card | null;
    account: Account | null;
    invoice: InvoiceDetail['invoice'] | null;
    invoiceStatus: InvoiceDetail['status'] | null;
    payableCents: number;
    items: ExpenseItem[];
  };

  function nextMonth(key: string): string {
    const [year = 0, month = 1] = key.split('-').map(Number);
    const next = new Date(Date.UTC(year, month, 1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function signed(item: Pick<ExpenseItem, 'type' | 'amountCents'>): number {
    return item.type === 'refund' ? -item.amountCents : item.amountCents;
  }

  function isExpense(item: Pick<ExpenseItem, 'type'> | Pick<Transaction, 'type'>): boolean {
    return item.type === 'expense' || item.type === 'refund';
  }

  let refs = $state<Refs | null>(null);
  let month = $state(nextMonth(currentMonth()));
  let cardFilter = $state('');
  let categoryFilter = $state('');
  let sourceFilter = $state<'all' | 'cards' | 'accounts'>('all');
  let groups = $state<ExpenseGroup[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      refs = refs ?? (await loadRefs(api));
      const availableCards = refs.cards.filter((c) => !cardFilter || c.id === cardFilter);

      const [accountTransactions, cardInvoices] = await Promise.all([
        api.transactions.list({ month }),
        Promise.all(availableCards.map((card) => api.invoices.list(card.id))),
      ]);

      const accountItems: ExpenseItem[] = accountTransactions
        .filter((t) => !t.cardId && isExpense(t))
        .map((t) => ({
          id: t.id,
          description: t.description,
          amountCents: t.amountCents,
          date: t.date,
          type: t.type,
          status: t.status,
          categoryId: t.categoryId,
          card: null,
          account: refs?.accounts.find((a) => a.id === t.accountId) ?? null,
          invoice: null,
          installmentNumber: t.installmentNumber,
          installmentCount: t.installmentCount,
        }));

      const invoiceSummaries = cardInvoices.flat().filter((i) => i.invoice.referenceMonth === month);
      const details = await Promise.all(invoiceSummaries.map((i) => api.invoices.get(i.invoice.id)));
      const nextGroups: ExpenseGroup[] = [];

      for (const detail of details) {
        const card = refs.cards.find((c) => c.id === detail.invoice.cardId) ?? null;
        const items = detail.items.filter((t) => t.type === 'expense' || t.type === 'refund').map((t) => ({
          id: t.id,
          description: t.description,
          amountCents: t.amountCents,
          date: t.date,
          type: t.type,
          status: t.status,
          categoryId: t.categoryId,
          card,
          account: null,
          invoice: detail.invoice,
          installmentNumber: t.installmentNumber,
          installmentCount: t.installmentCount,
        }));
        if (items.length > 0) {
          nextGroups.push({
            key: `card:${detail.invoice.id}`,
            label: card?.name ?? 'Cartão',
            source: 'card',
            card,
            account: null,
            invoice: detail.invoice,
            invoiceStatus: detail.status,
            payableCents: detail.payableCents,
            items,
          });
        }
      }

      const accountGroups = new Map<string, ExpenseItem[]>();
      for (const item of accountItems) {
        const key = item.account?.id ?? 'without-account';
        const items = accountGroups.get(key) ?? [];
        items.push(item);
        accountGroups.set(key, items);
      }
      for (const [key, items] of accountGroups) {
        const account = items[0]?.account ?? null;
        const payableCents = items
          .filter((item) => item.status === 'pending')
          .reduce((total, item) => total + signed(item), 0);
        nextGroups.push({
          key: `account:${key}`,
          label: account?.name ?? 'Conta não informada',
          source: 'account',
          card: null,
          account,
          invoice: null,
          invoiceStatus: null,
          payableCents,
          items,
        });
      }

      groups = nextGroups.sort((a, b) => {
        if (a.source !== b.source) return a.source === 'card' ? -1 : 1;
        return a.label.localeCompare(b.label, 'pt-BR');
      });
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void month;
    void cardFilter;
    untrack(() => void load());
  });

  const visibleGroups = $derived(
    groups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) => !categoryFilter || item.categoryId === categoryFilter,
        ),
      }))
      .filter((group) => {
        const sourceMatches =
          sourceFilter === 'all' ||
          (sourceFilter === 'cards' && group.source === 'card') ||
          (sourceFilter === 'accounts' && group.source === 'account');
        return sourceMatches && group.items.length > 0;
      }),
  );

  const visibleItems = $derived(visibleGroups.flatMap((group) => group.items));
  const totalCents = $derived(visibleItems.reduce((total, item) => total + signed(item), 0));
  const payableCents = $derived(
    visibleGroups.reduce((total, group) => {
      if (!categoryFilter) return total + group.payableCents;
      return (
        total +
        group.items
          .filter((item) => item.status === 'pending')
          .reduce((subtotal, item) => subtotal + signed(item), 0)
      );
    }, 0),
  );

  function statusLabel(item: ExpenseItem): string {
    if (item.type === 'refund') return 'Estorno';
    return item.status === 'pending' ? 'Pendente' : 'Pago';
  }
</script>

<section class="page" aria-labelledby="monthly-expenses-title">
  <Topbar
    id="monthly-expenses-title"
    title="Despesas do mês"
    subtitle="Cartões e contas consolidados pelo mês de referência"
  >
    <label class="month-toolbar-field">
      <span class="sr-only">Mês de referência</span>
      <input type="month" aria-label="Mês de referência" bind:value={month} />
    </label>
  </Topbar>

  <div class="content">
    <section class="card section monthly-expenses-intro">
      <div>
        <div class="eyebrow">Visão consolidada</div>
        <h2>O que está previsto para {formatMonth(month)}</h2>
        <p>
          Faturas de cartão usam o mês de vencimento; contas usam a data do lançamento. Assim, mensalidade escolar,
          plano de saúde e demais despesas aparecem junto com as parcelas dos cartões.
        </p>
      </div>
      <div class="monthly-expenses-filters">
        <label class="field filter-field">
          <span>Cartão</span>
          <select bind:value={cardFilter}>
            <option value="">Todos os cartões</option>
            {#each refs?.cards ?? [] as card (card.id)}<option value={card.id}>{card.name}</option>{/each}
          </select>
        </label>
        <label class="field filter-field">
          <span>Categoria</span>
          <select bind:value={categoryFilter}>
            <option value="">Todas as categorias</option>
            {#each refs?.categories ?? [] as category (category.id)}
              <option value={category.id}>{category.parentId ? '↳ ' : ''}{category.name}</option>
            {/each}
          </select>
        </label>
      </div>
    </section>

    <div class="filter-bar" role="group" aria-label="Origem da despesa">
      <button type="button" class:active={sourceFilter === 'all'} class="filter-chip" onclick={() => (sourceFilter = 'all')}>Todos</button>
      <button type="button" class:active={sourceFilter === 'cards'} class="filter-chip" onclick={() => (sourceFilter = 'cards')}>Cartões</button>
      <button type="button" class:active={sourceFilter === 'accounts'} class="filter-chip" onclick={() => (sourceFilter = 'accounts')}>Contas</button>
    </div>

    <Status
      {loading}
      {error}
      empty={!loading && !error && visibleGroups.length === 0}
      emptyText={`Nenhuma despesa encontrada para ${formatMonth(month)} com os filtros selecionados.`}
      onretry={load}
    />

    {#if !loading && !error && visibleGroups.length > 0}
      <div class="grid monthly-expenses-summary">
        <article class="card metric-card">
          <span class="label">Total no mês</span>
          <strong class="value negative">{formatBRL(totalCents)}</strong>
          <small>{visibleItems.length} despesas/estornos</small>
        </article>
        <article class="card metric-card">
          <span class="label">Falta pagar</span>
          <strong class="value">{formatBRL(payableCents)}</strong>
          <small>Considera faturas e contas pendentes</small>
        </article>
        <article class="card metric-card">
          <span class="label">Origens</span>
          <strong class="value">{visibleGroups.length}</strong>
          <small>Cartões e contas com movimento</small>
        </article>
      </div>

      {#each visibleGroups as group (group.key)}
        <section class="card section monthly-expenses-group">
          <div class="section-heading">
            <div class="card-main">
              <span class="monthly-source-icon"><Icon name={group.source === 'card' ? 'credit-card' : 'accounts'} size={18} /></span>
              <div>
                <h2>{group.label}</h2>
                <p>
                  {#if group.source === 'card' && group.invoice}
                    Fatura {formatMonth(group.invoice.referenceMonth)} · vence {formatDate(group.invoice.dueDate)} · {INVOICE_STATUS_LABEL[group.invoiceStatus ?? 'open']}
                  {:else}
                    Despesas lançadas em conta em {formatMonth(month)}
                  {/if}
                </p>
              </div>
            </div>
            <div class="monthly-group-total">
              <strong>{formatBRL(group.items.reduce((total, item) => total + signed(item), 0))}</strong>
              <span>{group.items.length} {group.items.length === 1 ? 'item' : 'itens'}</span>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table monthly-expenses-table">
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Categoria</th>
                  <th>Data</th>
                  <th>Parcela</th>
                  <th>Status</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>
                {#each group.items as item (item.id)}
                  <tr>
                    <td><strong>{item.description}</strong></td>
                    <td>{item.categoryId ? nameOf(refs?.categories ?? [], item.categoryId) : 'Sem categoria'}</td>
                    <td>{formatDate(item.date)}</td>
                    <td>{item.installmentNumber && item.installmentCount ? `${item.installmentNumber}/${item.installmentCount}x` : '—'}</td>
                    <td><span class={item.status === 'pending' ? 'status' : 'tx-confirmed'}>{statusLabel(item)}</span></td>
                    <td class="amount-cell {item.type === 'refund' ? 'positive' : 'negative'}">{formatBRL(signed(item))}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </section>
      {/each}
    {/if}
  </div>
</section>

<style>
  .month-toolbar-field input {
    min-width: 190px;
  }

  .monthly-expenses-intro {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    margin-bottom: 18px;
    background: linear-gradient(135deg, var(--panel), var(--panel-2));
  }

  .monthly-expenses-intro h2 {
    margin: 5px 0 4px;
  }

  .monthly-expenses-intro p {
    max-width: 900px;
    margin: 0;
    color: var(--text-muted);
  }

  .monthly-expenses-filters {
    display: flex;
    gap: 12px;
    min-width: min(420px, 100%);
  }

  .monthly-expenses-filters .field {
    flex: 1;
  }

  .monthly-expenses-summary {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-bottom: 20px;
  }

  .metric-card {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 20px 22px;
  }

  .metric-card small {
    color: var(--text-muted);
  }

  .monthly-expenses-group {
    margin-bottom: 20px;
  }

  .monthly-source-icon {
    display: inline-flex;
    width: 38px;
    height: 38px;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-2);
    color: var(--accent);
  }

  .monthly-group-total {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }

  .monthly-group-total strong {
    color: var(--red);
    font-size: 18px;
  }

  .monthly-group-total span {
    color: var(--text-muted);
    font-size: 12px;
  }

  .monthly-expenses-table {
    min-width: 760px;
  }

  .monthly-expenses-table th:nth-last-child(-n + 2),
  .monthly-expenses-table td:nth-last-child(-n + 2) {
    text-align: right;
  }

  .monthly-expenses-table td strong {
    display: block;
    max-width: 300px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .amount-cell {
    font-weight: 700;
    white-space: nowrap;
  }

  @media (max-width: 900px) {
    .monthly-expenses-intro {
      align-items: stretch;
      flex-direction: column;
    }

    .monthly-expenses-filters {
      min-width: 0;
    }

    .monthly-expenses-summary {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 560px) {
    .monthly-expenses-filters {
      flex-direction: column;
    }

    .month-toolbar-field input {
      min-width: 0;
      width: 100%;
    }
  }
</style>
