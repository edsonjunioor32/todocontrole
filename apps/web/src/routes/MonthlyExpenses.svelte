<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import Status from '../components/Status.svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import TransactionForm from './TransactionForm.svelte';
  import type { Transaction } from '../lib/types.ts';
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
  import type {
    MonthlyExpenseGroup,
    MonthlyExpenseItem,
    MonthlyExpenseSummary,
  } from '@todocontrole/core';

  type ExpenseGroup = MonthlyExpenseGroup;
  type ExpenseItem = MonthlyExpenseItem;

  function nextMonth(key: string): string {
    const [year = 0, month = 1] = key.split('-').map(Number);
    const next = new Date(Date.UTC(year, month, 1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  let refs = $state<Refs | null>(null);
  let month = $state(nextMonth(currentMonth()));
  let cardFilter = $state('');
  let categoryFilter = $state('');
  let sourceFilter = $state<'all' | 'cards' | 'accounts'>('all');
  let summary = $state<MonthlyExpenseSummary | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let editing = $state<Transaction | null>(null);
  let opening = $state<string | null>(null);
  let editError = $state<string | null>(null);
  let savingOwner = $state<string | null>(null);
  let ownerError = $state<string | null>(null);
  let ownerErrorId = $state<string | null>(null);
  let savedOwnerId = $state<string | null>(null);
  let loadId = 0;

  // A agregação vive no core (summarizeMonthlyExpenses) e chega pronta da API.
  async function load(quiet = false) {
    const id = ++loadId;
    if (!quiet) loading = true;
    error = null;
    try {
      const [loadedRefs, result] = await Promise.all([
        refs ?? loadRefs(api),
        api.monthlyExpenses({
          month,
          ...(cardFilter ? { cardId: cardFilter } : {}),
          ...(categoryFilter ? { categoryId: categoryFilter } : {}),
          source: sourceFilter,
        }),
      ]);
      if (id !== loadId) return false;
      refs = loadedRefs;
      summary = result;
      return true;
    } catch (err) {
      if (id === loadId) error = errorMessage(err);
      return false;
    } finally {
      if (id === loadId) loading = false;
    }
  }

  $effect(() => {
    void month;
    void cardFilter;
    void categoryFilter;
    void sourceFilter;
    untrack(() => void load());
  });

  const cardsById = $derived(new Map((refs?.cards ?? []).map((c) => [c.id, c])));
  const accountsById = $derived(new Map((refs?.accounts ?? []).map((a) => [a.id, a])));
  const visibleGroups = $derived(
    [...(summary?.groups ?? [])].sort((a, b) => {
      if (a.source !== b.source) return a.source === 'card' ? -1 : 1;
      return groupLabel(a).localeCompare(groupLabel(b), 'pt-BR');
    }),
  );
  const itemCount = $derived(visibleGroups.reduce((n, g) => n + g.items.length, 0));
  const peopleTotals = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const group of visibleGroups)
      for (const item of group.items)
        for (const share of itemShares(item))
          totals.set(share.personId, (totals.get(share.personId) ?? 0) + share.amountCents);
    return [...totals].sort((a, b) => b[1] - a[1]);
  });

  function itemShares(item: ExpenseItem) {
    if (item.shares?.length) return item.shares.filter((share) => share.amountCents !== 0);
    if (!refs) return [];
    const other = item.signedCents - item.selfCents;
    return [
      { personId: refs.self.id, amountCents: item.selfCents },
      ...(other ? [{ personId: '', amountCents: other }] : []),
    ].filter((share) => share.amountCents !== 0);
  }

  function personLabel(id: string) {
    if (id === refs?.self.id) return 'Você';
    return refs?.people.find((person) => person.id === id)?.name ?? 'Responsável não identificado';
  }

  async function changeOwner(item: ExpenseItem, event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const previous = itemShares(item)[0]?.personId;
    if (!previous || savingOwner || select.value === previous) return;
    const personId = select.value;
    savingOwner = item.id;
    ownerErrorId = item.id;
    ownerError = null;
    savedOwnerId = null;
    try {
      await api.transactions.update(item.id, { splits: [{ personId, percent: 100 }] });
      if (await load(true)) savedOwnerId = item.id;
    } catch (err) {
      select.value = previous;
      ownerError = errorMessage(err);
    } finally {
      savingOwner = null;
    }
  }

  async function openEdit(id: string) {
    if (opening) return;
    opening = id;
    editError = null;
    try {
      editing = await api.transactions.get(id);
    } catch (err) {
      editError = errorMessage(err);
    } finally {
      opening = null;
    }
  }

  function groupLabel(group: ExpenseGroup): string {
    if (group.source === 'card') return cardsById.get(group.cardId ?? '')?.name ?? 'Cartão';
    return accountsById.get(group.accountId ?? '')?.name ?? 'Conta não informada';
  }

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
        <h2>{formatMonth(month)}</h2>
        <p>Cartões pelo vencimento da fatura. Contas pela data do lançamento.</p>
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
      {#if editError}<p class="error-text" role="alert">{editError}</p>{/if}
      <div class="grid monthly-expenses-summary">
        <article class="card metric-card">
          <span class="label">Total das faturas/contas</span>
          <strong class="value negative">{formatBRL(summary?.totalCents ?? 0)}</strong>
          <small>Valor bruto · {itemCount} despesas/estornos</small>
        </article>
        <article class="card metric-card">
          <span class="label">Minha parte</span>
          <strong class="value negative">{formatBRL(summary?.selfCents ?? 0)}</strong>
          <small>Somente a sua parte nas divisões</small>
        </article>
        <article class="card metric-card">
          <span class="label">Falta pagar</span>
          <strong class="value">{formatBRL(summary?.payableCents ?? 0)}</strong>
          <small>Considera faturas e contas pendentes</small>
        </article>
      </div>

      <section class="card section monthly-expenses-group">
        <div class="section-heading"><div><h2>Por responsável</h2><p>Total líquido de cada pessoa com os filtros selecionados</p></div></div>
        <ul class="responsible-grid">
          {#each peopleTotals as [personId, cents] (personId)}
            <li><span>{personLabel(personId)}</span><strong>{formatBRL(cents)}</strong></li>
          {/each}
        </ul>
      </section>

      {#each visibleGroups as group (group.key)}
        <section class="card section monthly-expenses-group">
          <div class="section-heading">
            <div class="card-main">
              <span class="monthly-source-icon"><Icon name={group.source === 'card' ? 'credit-card' : 'accounts'} size={18} /></span>
              <div>
                <h2>{groupLabel(group)}</h2>
                <p>
                  {#if group.source === 'card'}
                    Fatura {formatMonth(month)}{group.invoiceDueDate ? ` · vence ${formatDate(group.invoiceDueDate)}` : ''} · {INVOICE_STATUS_LABEL[(group.invoiceStatus ?? 'open') as keyof typeof INVOICE_STATUS_LABEL]}
                  {:else}
                    Despesas lançadas em conta em {formatMonth(month)}
                  {/if}
                </p>
              </div>
            </div>
            <div class="monthly-group-total">
              <strong>{formatBRL(group.totalCents)}</strong>
              <span>Minha parte {formatBRL(group.selfCents)}</span>
              <span>{group.items.length} {group.items.length === 1 ? 'item' : 'itens'}</span>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table monthly-expenses-table">
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Responsáveis</th>
                  <th>Valor</th>
                  <th><span class="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {#each group.items as item (item.id)}
                  {@const shares = itemShares(item)}
                  <tr>
                    <td><strong>{item.description}</strong><small>
                      {formatDate(item.date)} · {statusLabel(item)}
                      {#if item.installmentNumber && item.installmentCount} · {item.installmentNumber}/{item.installmentCount}{/if}
                      {#if item.categoryId} · {nameOf(refs?.categories ?? [], item.categoryId)}{/if}
                    </small></td>
                    <td class="responsible-cell">
                      {#if shares.length === 1 && shares[0]?.personId && refs?.people.some((person) => person.id === shares[0]?.personId)}
                        <select
                          class="owner-select"
                          aria-label={`Responsável por ${item.description}`}
                          value={shares[0].personId}
                          disabled={savingOwner !== null || opening !== null}
                          onchange={(event) => changeOwner(item, event)}
                        >
                          {#each refs.people as person (person.id)}
                            <option value={person.id}>{personLabel(person.id)}</option>
                          {/each}
                        </select>
                        <span class="owner-feedback" role="status">
                          {#if savedOwnerId === item.id}
                            <small class="owner-saved">✓ Responsável salvo</small>
                          {:else if savingOwner === item.id}
                            <small>Salvando…</small>
                          {/if}
                        </span>
                      {:else}
                        {#each shares as share}
                          <span>{personLabel(share.personId)} <b>{formatBRL(share.amountCents)}</b></span>
                        {/each}
                      {/if}
                      {#if ownerError && ownerErrorId === item.id}<small role="alert">{ownerError}</small>{/if}
                    </td>
                    <td class="amount-cell {item.type === 'refund' ? 'positive' : 'negative'}">{formatBRL(item.signedCents)}</td>
                    <td><button type="button" class="icon-button" title="Editar lançamento" aria-label={`Editar ${item.description}`} disabled={opening !== null || savingOwner !== null} onclick={() => openEdit(item.id)}><Icon name="edit" size={16} /></button></td>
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

{#if editing && refs}
  <Modal title="Editar lançamento" onclose={() => (editing = null)}>
    <TransactionForm {api} {refs} {editing} oncancel={() => (editing = null)} onsaved={() => { editing = null; void load(); }} />
  </Modal>
{/if}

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

  .responsible-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr));
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .responsible-grid li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-2);
  }

  .responsible-cell span { display: block; }
  .owner-feedback:not(:empty) { margin-top: 4px; }
  .monthly-expenses-table .owner-saved { color: var(--accent); font-weight: 600; }
  .owner-select {
    width: min(100%, 190px);
    min-height: 36px;
  }
  .monthly-expenses-table td small { display: block; color: var(--text-muted); }
  .monthly-expenses-table strong, .responsible-cell { overflow-wrap: anywhere; }
  .responsible-grid strong, .responsible-cell b, .amount-cell { font-variant-numeric: tabular-nums; }

  .monthly-expenses-table th:nth-last-child(-n + 2),
  .monthly-expenses-table td:nth-last-child(-n + 2) {
    text-align: right;
  }

  .monthly-expenses-table td strong {
    display: block;
    max-width: 300px;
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
    .monthly-expenses-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .monthly-expenses-table, .monthly-expenses-table tbody { display: block; }
    .monthly-expenses-table tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto auto;
      align-items: center;
      border-bottom: 1px solid var(--line);
    }
    .monthly-expenses-table td { border: 0; }
    .monthly-expenses-table td:first-child { grid-row: 1; grid-column: 1; }
    .monthly-expenses-table .responsible-cell { grid-row: 2; grid-column: 1 / -1; padding-top: 0; }
    .monthly-expenses-table .amount-cell { grid-row: 1; grid-column: 2; }
    .monthly-expenses-table td:last-child { grid-row: 1; grid-column: 3; }
    .monthly-expenses-filters {
      flex-direction: column;
    }

    .month-toolbar-field input {
      min-width: 0;
      width: 100%;
    }
  }
</style>
