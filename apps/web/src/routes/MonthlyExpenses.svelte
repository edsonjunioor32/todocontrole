<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import Status from '../components/Status.svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import TransactionForm from './TransactionForm.svelte';
  import type { Transaction, TransactionPatch } from '../lib/types.ts';
  import { untrack } from 'svelte';
  import { api } from '../lib/session.svelte.ts';
  import type { EditScope } from '../lib/api.ts';
  import { updateTransactionWithConfirmation } from '../lib/transaction-edit.ts';
  import ClosedInvoiceConfirmation from '../components/ClosedInvoiceConfirmation.svelte';
  import { parseMoney } from '@todocontrole/core';
  import type { SplitShareInput } from '../lib/types.ts';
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

  let refs = $state<Refs | null>(null);
  let month = $state(currentMonth());
  let cardFilter = $state('');
  let categoryFilter = $state('');
  let sourceFilter = $state<'all' | 'cards' | 'accounts'>('all');
  let summary = $state<MonthlyExpenseSummary | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let editing = $state<Transaction | null>(null);
  let opening = $state<string | null>(null);
  let editError = $state<string | null>(null);
  type Share = { personId: string; amountCents: number };
  type Feedback = { id: string; status: 'saving' | 'saved' | 'error'; message: string };
  let feedback = $state<Feedback | null>(null);
  let batchSaving = $state(false);
  const saving = $derived(batchSaving || feedback?.status === 'saving');
  let scopeAsk = $state<((scope: EditScope | null) => void) | null>(null);
  let closedAsk = $state<((ok: boolean) => void) | null>(null);
  let allocEdit = $state<{ id: string; values: Record<string, string>; error: string | null } | null>(
    null,
  );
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
      // Recarga silenciosa (após salvar) não derruba a tela já exibida.
      if (id === loadId && !quiet) error = errorMessage(err);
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
    untrack(() => {
      clearBatch();
      void load();
    });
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
          if (share.personId) totals.set(share.personId, (totals.get(share.personId) ?? 0) + share.amountCents);
    return [...totals].sort((a, b) => b[1] - a[1]);
  });

  function itemShares(item: ExpenseItem): Share[] {
    return (item.shares ?? []).filter((share) => share.amountCents !== 0);
  }

  let selectedPerson = $state('');
  let selectedItems = $state<string[]>([]);
  let batchCategory = $state<string | null>(null);
  let batchMessage = $state('');

  function clearBatch() {
    selectedItems = [];
    batchCategory = null;
    batchMessage = '';
  }

  function toggleItem(id: string, checked: boolean) {
    selectedItems = checked ? [...selectedItems, id] : selectedItems.filter((itemId) => itemId !== id);
  }

  async function saveCategoryBatch() {
    if (saving || batchCategory === null) return;
    const categoryId = batchCategory || null;
    const items = personItems.filter(({ item }) => selectedItems.includes(item.id) && item.categoryId !== categoryId);
    if (!items.length) {
      batchMessage = 'Os lançamentos selecionados já estão nessa categoria.';
      return;
    }
    batchSaving = true;
    batchMessage = '';
    const savedIds = new Set<string>();
    let detail = '';
    let confirmedClosed = false;
    try {
      for (const { item } of items) {
        const saved = await updateTransactionWithConfirmation(
          api.transactions, item.id, { categoryId },
          async () => {
            if (!confirmedClosed) confirmedClosed = await askClosedInvoice();
            return confirmedClosed;
          },
          'this',
        );
        if (!saved) {
          detail = 'Operação interrompida na confirmação de fatura fechada.';
          break;
        }
        savedIds.add(item.id);
      }
    } catch (err) {
      detail = errorMessage(err);
    } finally {
      if (savedIds.size && !(await load(true))) {
        detail += ' Não foi possível atualizar os subtotais.';
      }
      selectedItems = selectedItems.filter((id) => !savedIds.has(id) && items.some(({ item }) => item.id === id));
      batchMessage = `Categoria atualizada em ${savedIds.size} de ${items.length} lançamentos. ${detail}`.trim();
      batchSaving = false;
    }
  }
  const personItems = $derived.by(() =>
    visibleGroups.flatMap((group) =>
      group.items.flatMap((item) => {
        const share = itemShares(item).find((entry) => entry.personId === selectedPerson);
        return share ? [{ item, origin: groupLabel(group), cents: share.amountCents }] : [];
      }),
    ).sort((a, b) => b.item.date.localeCompare(a.item.date)),
  );
  const personCategories = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const { item, cents } of personItems) {
      const label = nameOf(refs?.categories ?? [], item.categoryId) || 'Sem categoria';
      totals.set(label, (totals.get(label) ?? 0) + cents);
    }
    return [...totals].sort((a, b) => b[1] - a[1]);
  });

  function canEditOwner(shares: readonly Share[]): boolean {
    const only = shares.length === 1 ? shares[0] : undefined;
    return Boolean(only?.personId && refs?.people.some((person) => person.id === only.personId));
  }

  function personLabel(id: string) {
    if (id === refs?.self.id) return 'Você';
    return refs?.people.find((person) => person.id === id)?.name ?? 'Responsável não identificado';
  }

  function askScope(): Promise<EditScope | null> {
    return new Promise((resolve) => {
      scopeAsk = (scope) => {
        scopeAsk = null;
        resolve(scope);
      };
    });
  }

  function askClosedInvoice(): Promise<boolean> {
    return new Promise((resolve) => {
      closedAsk = (ok) => {
        closedAsk = null;
        resolve(ok);
      };
    });
  }

  /** Aplica a edição rápida com as confirmações de parcela e fatura fechada. */
  async function saveQuickEdit(item: ExpenseItem, patch: TransactionPatch, message: string) {
    const scope = (item.installmentCount ?? 0) > 1 ? await askScope() : undefined;
    if (scope === null) return false;
    feedback = { id: item.id, status: 'saving', message: 'Salvando…' };
    try {
      const saved = await updateTransactionWithConfirmation(
        api.transactions,
        item.id,
        patch,
        askClosedInvoice,
        scope,
      );
      if (!saved) {
        feedback = null;
        return false;
      }
    } catch (err) {
      feedback = { id: item.id, status: 'error', message: errorMessage(err) };
      return false;
    }
    // O PATCH já gravou: uma falha no recarregamento só acrescenta um aviso.
    const reloaded = await load(true);
    feedback = {
      id: item.id,
      status: 'saved',
      message: reloaded
        ? `✓ ${message}`
        : `✓ ${message}, mas não foi possível atualizar os totais.`,
    };
    return true;
  }

  async function changeOwner(item: ExpenseItem, event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const previous = itemShares(item)[0]?.personId;
    if (!previous || saving || select.value === previous) return;
    const ok = await saveQuickEdit(item, { splits: [{ personId: select.value, percent: 100 }] }, 'Responsável salvo');
    if (!ok) select.value = previous;
  }

  async function changeCategory(item: ExpenseItem, event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const categoryId = select.value || null;
    if (saving || categoryId === item.categoryId) return;
    const saved = await saveQuickEdit(item, { categoryId }, 'Categoria salva');
    if (!saved) select.value = item.categoryId ?? '';
  }

  async function refreshAfterEdit() {
    const refreshed = await load(true);
    if (!refreshed) error = 'Lançamento salvo, mas não foi possível atualizar os totais. Tente novamente.';
  }

  function startAllocEdit(item: ExpenseItem) {
    const values: Record<string, string> = {};
    for (const share of itemShares(item))
      values[share.personId] = (share.amountCents / 100).toFixed(2).replace('.', ',');
    allocEdit = { id: item.id, values, error: null };
  }

  async function saveAlloc(item: ExpenseItem) {
    if (!allocEdit) return;
    const splits: SplitShareInput[] = [];
    for (const [personId, text] of Object.entries(allocEdit.values)) {
      const cents = parseMoney(text);
      if (cents === null) {
        allocEdit.error = `Valor inválido para ${personLabel(personId)}.`;
        return;
      }
      if (cents !== 0) splits.push({ personId, amountCents: cents });
    }
    const sum = splits.reduce((n, sp) => n + (sp.amountCents ?? 0), 0);
    const total = Math.abs(item.signedCents);
    if (sum !== total) {
      allocEdit.error = `A soma da divisão (${formatBRL(sum)}) precisa ser igual ao total (${formatBRL(total)}).`;
      return;
    }
    allocEdit.error = null;
    if (await saveQuickEdit(item, { splits }, 'Divisão salva')) allocEdit = null;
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

{#snippet categorySelect(item: ExpenseItem, context: string)}
  <select
    class="owner-select"
    aria-label={`Trocar categoria de ${item.description}${context}`}
    value={item.categoryId ?? ''}
    disabled={saving || opening !== null}
    onchange={(event) => changeCategory(item, event)}
  >
    <option value="">Sem categoria</option>
    {#each refs?.categories ?? [] as category (category.id)}
      <option value={category.id}>{category.parentId ? '↳ ' : ''}{category.name}</option>
    {/each}
  </select>
{/snippet}

<section class="page" aria-labelledby="monthly-expenses-title">
  <Topbar
    id="monthly-expenses-title"
    title="Despesas do mês"
    subtitle="Cartões e contas consolidados pelo mês de referência"
  >
    <label class="month-toolbar-field">
      <span class="sr-only">Mês de referência</span>
      <input type="month" aria-label="Mês de referência" bind:value={month} disabled={batchSaving} />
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
          <select bind:value={cardFilter} disabled={batchSaving}>
            <option value="">Todos os cartões</option>
            {#each refs?.cards ?? [] as card (card.id)}<option value={card.id}>{card.name}</option>{/each}
          </select>
        </label>
        <label class="field filter-field">
          <span>Categoria</span>
          <select bind:value={categoryFilter} disabled={batchSaving}>
            <option value="">Todas as categorias</option>
            {#each refs?.categories ?? [] as category (category.id)}
              <option value={category.id}>{category.parentId ? '↳ ' : ''}{category.name}</option>
            {/each}
          </select>
        </label>
      </div>
    </section>

    <div class="filter-bar" role="group" aria-label="Origem da despesa">
      <button type="button" disabled={batchSaving} class:active={sourceFilter === 'all'} class="filter-chip" onclick={() => (sourceFilter = 'all')}>Todos</button>
      <button type="button" disabled={batchSaving} class:active={sourceFilter === 'cards'} class="filter-chip" onclick={() => (sourceFilter = 'cards')}>Cartões</button>
      <button type="button" disabled={batchSaving} class:active={sourceFilter === 'accounts'} class="filter-chip" onclick={() => (sourceFilter = 'accounts')}>Contas</button>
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
            <li>
              <button type="button" disabled={batchSaving} aria-pressed={selectedPerson === personId} onclick={() => { clearBatch(); selectedPerson = selectedPerson === personId ? '' : personId; }}>
                <span>{personLabel(personId)}</span><strong>{formatBRL(cents)}</strong>
              </button>
            </li>
          {/each}
        </ul>
      </section>

      {#if selectedPerson}
        <section class="card section monthly-expenses-group" aria-labelledby="person-detail-title">
          <div class="section-heading">
            <div>
              <h2 id="person-detail-title">Despesas de {personLabel(selectedPerson)}</h2>
              <p>{formatMonth(month)} · {personItems.length} lançamentos · Total líquido {formatBRL(personItems.reduce((sum, row) => sum + row.cents, 0))}</p>
            </div>
          </div>
          {#if feedback?.status === 'saved'}
            <p role="status">{feedback.message}</p>
          {/if}
          {#if batchMessage}<p role="status">{batchMessage}</p>{/if}
          {#if personItems.length}
            <h3>Por categoria</h3>
            <dl class="category-totals">
              {#each personCategories as [category, cents] (category)}
                <div><dt>{category}</dt><dd>{formatBRL(cents)}</dd></div>
              {/each}
            </dl>
            <h3>Lançamentos</h3>
            <div class="batch-category">
              <label>
                <input type="checkbox" checked={personItems.every(({ item }) => selectedItems.includes(item.id))} disabled={saving} onchange={(event) => (selectedItems = event.currentTarget.checked ? personItems.map(({ item }) => item.id) : [])} />
                Selecionar todos
              </label>
              <label>
                Nova categoria
                <select class="owner-select" bind:value={batchCategory} disabled={saving || !selectedItems.length}>
                  <option value={null} disabled>Escolha uma categoria</option>
                  <option value="">Sem categoria</option>
                  {#each refs?.categories ?? [] as category (category.id)}
                    <option value={category.id}>{category.parentId ? '↳ ' : ''}{category.name}</option>
                  {/each}
                </select>
              </label>
              <button type="button" class="button" disabled={saving || opening !== null || !selectedItems.length || batchCategory === null} onclick={saveCategoryBatch}>
                {batchSaving ? 'Aplicando…' : `Aplicar categoria (${selectedItems.length})`}
              </button>
            </div>
            <ul class="person-items">
              {#each personItems as { item, origin, cents } (item.id)}
                {@const shares = itemShares(item)}
                {@const shared = shares.length > 1 || cents !== item.signedCents}
                <li>
                  <div class="person-item-description">
                    <label><input type="checkbox" aria-label={`Selecionar ${item.description}`} checked={selectedItems.includes(item.id)} disabled={saving} onchange={(event) => toggleItem(item.id, event.currentTarget.checked)} /> <strong>{item.description}</strong></label>
                    <small>{formatDate(item.date)} · {origin} · {nameOf(refs?.categories ?? [], item.categoryId) || 'Sem categoria'}</small>
                    {#if shared}
                      <div class="person-item-shares" role="group" aria-label="Partes da despesa">
                        {#each shares as share (share.personId)}
                          <small>{personLabel(share.personId)} <b>{formatBRL(share.amountCents)}</b></small>
                        {/each}
                      </div>
                    {/if}
                  </div>
                  <div class="person-item-amount">
                    <strong>{formatBRL(cents)}</strong>
                    <small class="allocation-badge" class:shared>{shared ? 'Dividida' : '100% da pessoa'}</small>
                  </div>
                  <div class="person-item-actions">
                    <label>
                      <span class="sr-only">Categoria</span>
                      {@render categorySelect(item, ' na visão analítica')}
                    </label>
                    {#if canEditOwner(shares)}
                      <select
                        class="owner-select"
                        aria-label={`Trocar responsável na análise de ${item.description}`}
                        value={selectedPerson}
                        disabled={saving || opening !== null}
                        onchange={(event) => changeOwner(item, event)}
                      >
                        {#each refs?.people ?? [] as person (person.id)}
                          <option value={person.id}>{person.name}</option>
                        {/each}
                      </select>
                    {/if}
                    <button type="button" class="button ghost" aria-label={`Editar na análise: ${item.description}`} disabled={saving || opening !== null} onclick={() => openEdit(item.id)}>
                      {shared ? 'Editar divisão' : 'Editar'}
                    </button>
                    {#if feedback?.id === item.id && feedback.status === 'error'}
                      <small role="alert">{feedback.message}</small>
                    {/if}
                  </div>
                </li>
              {/each}
            </ul>
          {:else}
            <p>Nenhum lançamento para esta pessoa com os filtros selecionados.</p>
          {/if}
        </section>
      {/if}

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
                    </small>
                    <label class="monthly-category-edit">
                      <span class="sr-only">Categoria</span>
                      {@render categorySelect(item, '')}
                    </label></td>
                    <td class="responsible-cell">
                      {#if allocEdit?.id === item.id}
                        <form class="alloc-form" onsubmit={(e) => { e.preventDefault(); void saveAlloc(item); }}>
                          {#each Object.keys(allocEdit.values) as personId (personId)}
                            <label>
                              <span>{personLabel(personId)}</span>
                              <input inputmode="decimal" aria-label={`Valor de ${personLabel(personId)}`} bind:value={allocEdit.values[personId]} />
                            </label>
                          {/each}
                          {#if allocEdit.error}<small role="alert">{allocEdit.error}</small>{/if}
                          <div class="alloc-actions">
                            <button type="submit" class="button" disabled={saving}>Salvar divisão</button>
                            <button type="button" class="button ghost" onclick={() => (allocEdit = null)}>Cancelar edição</button>
                          </div>
                        </form>
                      {:else if canEditOwner(shares)}
                        <select
                          class="owner-select"
                          aria-label={`Responsável por ${item.description}`}
                          value={shares[0]?.personId}
                          disabled={saving || opening !== null}
                          onchange={(event) => changeOwner(item, event)}
                        >
                          {#each refs?.people ?? [] as person (person.id)}
                            <option value={person.id}>{person.name}</option>
                          {/each}
                        </select>
                      {:else}
                        {#each shares as share (share.personId)}
                          <span>{personLabel(share.personId)} <b>{formatBRL(share.amountCents)}</b></span>
                        {/each}
                        {#if shares.length > 1}
                          <button type="button" class="link-button" aria-label={`Editar divisão de ${item.description}`} disabled={saving} onclick={() => startAllocEdit(item)}>Editar divisão</button>
                        {/if}
                      {/if}
                      {#if feedback?.id === item.id && feedback.message}
                        <span class="owner-feedback" role={feedback.status === 'error' ? 'alert' : 'status'}>
                          <small class:owner-saved={feedback.status === 'saved'}>{feedback.message}</small>
                        </span>
                      {/if}
                    </td>
                    <td class="amount-cell {item.type === 'refund' ? 'positive' : 'negative'}">{formatBRL(item.signedCents)}</td>
                    <td><button type="button" class="icon-button" title="Editar lançamento" aria-label={`Editar ${item.description}`} disabled={opening !== null || saving} onclick={() => openEdit(item.id)}><Icon name="edit" size={16} /></button></td>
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
    <TransactionForm {api} {refs} {editing} oncancel={() => (editing = null)} onsaved={() => { editing = null; void refreshAfterEdit(); }} />
  </Modal>
{/if}

{#if scopeAsk}
  <Modal title="Alterar parcelas" onclose={() => scopeAsk?.(null)}>
    <p>Este lançamento é parcelado. Aplicar a alteração em quais parcelas?</p>
    <div class="modal-actions">
      <button type="button" class="button" onclick={() => scopeAsk?.('this')}>Só esta parcela</button>
      <button type="button" class="button" onclick={() => scopeAsk?.('following')}>Esta e as próximas</button>
      <button type="button" class="button" onclick={() => scopeAsk?.('all')}>Todas as parcelas</button>
      <button type="button" class="button ghost" onclick={() => scopeAsk?.(null)}>Cancelar</button>
    </div>
  </Modal>
{/if}

{#if closedAsk}
  <ClosedInvoiceConfirmation onanswer={closedAsk} batch={batchSaving} />
{/if}

<style>
  .alloc-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .alloc-form label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .alloc-form input {
    max-width: 110px;
  }

  .alloc-actions,
  .modal-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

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

  .responsible-grid button {
    width: 100%;
    text-align: left;
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-2);
  }

  .responsible-grid button[aria-pressed='true'] { outline: 2px solid currentColor; outline-offset: -2px; }
  .category-totals, .person-items { padding: 0; list-style: none; }
  .category-totals div, .person-items li {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }
  .category-totals dd { margin: 0; }
  .category-totals dd, .person-item-amount { text-align: right; flex-shrink: 0; }
  .person-item-description { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
  .person-item-shares { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; }
  .person-items small { display: block; }
  .batch-category, .person-item-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .batch-category { margin-block: 12px; }
  .batch-category label { display: flex; align-items: center; gap: 6px; }
  .batch-category select, .person-item-actions select { max-width: min(160px, 100%); }
  .batch-category label, .person-item-actions label { min-width: 0; }
  .person-item-actions small[role='alert'] { flex-basis: 100%; }
  .person-items li { flex-wrap: wrap; align-items: center; }
  .allocation-badge { padding: 2px 7px; border-radius: var(--radius-sm); background: var(--panel-2); }
  .allocation-badge.shared { border: 1px solid var(--line); }
  @media (max-width: 600px) {
    .person-item-actions { flex-basis: 100%; }
  }

  .responsible-cell span { display: block; }
  .owner-feedback:not(:empty) { margin-top: 4px; }
  .monthly-expenses-table .owner-saved { color: var(--accent); font-weight: 600; }
  .owner-select {
    width: min(100%, 190px);
    min-height: 36px;
  }
  .monthly-category-edit { display: block; margin-top: 6px; }
  .person-item-actions > .owner-select { width: 120px; }
  .person-item-actions > label > .owner-select { width: 150px; }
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
