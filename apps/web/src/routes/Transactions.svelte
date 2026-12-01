<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import Icon from '../components/Icon.svelte';
  import { untrack } from 'svelte';
  import Modal from '../components/Modal.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { currentMonth, errorMessage, formatBRL, formatDate, TYPE_LABEL } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { Transaction } from '../lib/types.ts';
  import TransactionForm from './TransactionForm.svelte';

  let month = $state(currentMonth());
  let accountId = $state('');
  let cardId = $state('');
  let categoryId = $state('');
  let personId = $state('');
  let refs = $state<Refs | null>(null);
  let txs = $state<Transaction[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let editing = $state<Transaction | null>(null);
  let creating = $state(false);
  let deleting = $state<Transaction | null>(null);
  let actionError = $state<string | null>(null);
  let loadRequest = 0;

  async function load() {
    const request = ++loadRequest;
    const requestedMonth = month;
    const requestedCard = cardId;
    const isCurrent = () =>
      request === loadRequest && month === requestedMonth && cardId === requestedCard;
    loading = true;
    error = null;
    try {
      const [r, t] = await Promise.all([
        refs ? Promise.resolve(refs) : loadRefs(api),
        api.transactions.list({ month: requestedMonth || undefined, cardId: requestedCard || undefined }),
      ]);
      if (!isCurrent()) return;
      refs = r;
      txs = t;
    } catch (err) {
      if (isCurrent()) error = errorMessage(err);
    } finally {
      if (isCurrent()) loading = false;
    }
  }

  $effect(() => {
    void month;
    void cardId;
    untrack(() => void load());
    return () => {
      loadRequest++;
    };
  });

  type KindFilter = 'all' | 'expense' | 'income' | 'pending';
  const KINDS: { id: KindFilter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'expense', label: 'Despesas' },
    { id: 'income', label: 'Receitas' },
    { id: 'pending', label: 'Pendentes' },
  ];
  let kindFilter = $state<KindFilter>('all');

  const visible = $derived(
    txs.filter(
      (t) =>
        (kindFilter === 'all' ||
          (kindFilter === 'pending' ? t.status === 'pending' : kindFilter === 'income' ? t.type === 'income' || t.type === 'refund' : t.type === 'expense')) &&
        (!accountId || t.accountId === accountId) &&
        (!categoryId || t.categoryId === categoryId) &&
        (!personId || t.splits.some((s) => s.personId === personId && s.amountCents !== 0)),
    ),
  );

  async function remove(scope: 'this' | 'following' | 'all') {
    if (!deleting) return;
    actionError = null;
    try {
      await api.transactions.remove(deleting.id, scope);
      deleting = null;
      await load();
    } catch (err) {
      actionError = errorMessage(err);
    }
  }

  const totals = $derived(
    visible.reduce(
      (acc, t) => {
        const v = signed(t);
        if (t.type !== 'transfer') {
          if (v > 0) acc.in += v;
          else acc.out += -v;
        }
        return acc;
      },
      { in: 0, out: 0 },
    ),
  );

  function signed(t: Transaction) {
    return t.type === 'income' || t.type === 'refund' ? t.amountCents : -t.amountCents;
  }
</script>

<section class="page" aria-labelledby="tx-title">
  <Topbar id="tx-title" title="Transações" subtitle="Controle analítico de cada movimentação financeira"><input class="month-select" type="month" aria-label="Mês de referência" bind:value={month} />
    <button type="button" class="button primary" onclick={() => (creating = true)} disabled={!refs}><Icon name="plus" size={16} /><span>Novo Lançamento</span>    </button></Topbar>
  <div class="content">

  <section class="card section" aria-labelledby="tx-list-title">
    <div class="section-heading">
      <div>
        <h2 id="tx-list-title">Extrato de Lançamentos</h2>
        {#if !loading && !error}
          <p>{visible.length} {visible.length === 1 ? 'resultado encontrado' : 'resultados encontrados'} em {month}</p>
        {/if}
      </div>
      <button type="button" class="button primary" onclick={() => (creating = true)} disabled={!refs}>
        <Icon name="plus" size={16} /> Novo Lançamento
      </button>
    </div>
    <form class="filter-grid" aria-label="Filtros" onsubmit={(e) => e.preventDefault()}>
      <div class="field filter-field">
        <label for="tx-f-account">Conta</label>
        <select id="tx-f-account" bind:value={accountId}>
          <option value="">Todas as contas</option>
          {#each refs?.accounts ?? [] as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
        </select>
      </div>
      <div class="field filter-field">
        <label for="tx-f-card">Cartão</label>
        <select id="tx-f-card" bind:value={cardId}>
          <option value="">Todos os cartões</option>
          {#each refs?.cards ?? [] as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      </div>
      <div class="field filter-field">
        <label for="tx-f-category">Categoria</label>
        <select id="tx-f-category" bind:value={categoryId}>
          <option value="">Todas as categorias</option>
          {#each refs?.categories ?? [] as c (c.id)}
            <option value={c.id}>{c.parentId ? '↳ ' : ''}{c.name}</option>
          {/each}
        </select>
      </div>
      <div class="field filter-field">
        <label for="tx-f-person">Pessoa</label>
        <select id="tx-f-person" bind:value={personId}>
          <option value="">Todas as pessoas</option>
          {#each refs?.people ?? [] as p (p.id)}<option value={p.id}>{p.isSelf ? 'Eu' : p.name}</option
            >{/each}
        </select>
      </div>
    </form>
    <div class="filter-bar" role="group" aria-label="Tipo de lançamento">
      {#each KINDS as k (k.id)}
        <button
          type="button"
          class="filter-chip"
          class:active={kindFilter === k.id}
          aria-pressed={kindFilter === k.id}
          onclick={() => (kindFilter = k.id)}>{k.label}</button
        >
      {/each}
    </div>

    {#if !loading && !error}
      <div class="selection-summary">
        <div class="selection-total">
          <span>Entradas selecionadas</span><strong class="positive">{formatBRL(totals.in)}</strong>
        </div>
        <div class="selection-total">
          <span>Saídas selecionadas</span><strong class="negative">{formatBRL(totals.out)}</strong>
        </div>
      </div>
    {/if}

    <Status
      {loading}
      {error}
      empty={visible.length === 0}
      emptyText="Nenhum lançamento encontrado para os filtros selecionados."
      onretry={load}
    />

    {#if !loading && !error && refs && visible.length > 0}
      {@const r = refs}
      <ul class="transaction-list" role="list">
        {#each visible as t (t.id)}
          {@const kind = t.type === 'income' || t.type === 'refund' ? 'income' : t.type === 'expense' ? 'expense' : 'transfer'}
          <li class="transaction-row">
            <div class="transaction-description">
              <span class="transaction-icon {kind}"><Icon name={kind} size={18} /></span>
              <div class="transaction-text">
                <strong>{t.description}</strong>
                <div class="transaction-meta">
                  <span class="transaction-tag">{t.categoryId ? nameOf(r.categories, t.categoryId) : TYPE_LABEL[t.type]}</span>
                  <span>· {t.cardId ? nameOf(r.cards, t.cardId) : nameOf(r.accounts, t.accountId)}</span>
                  {#if t.splits.some((s) => s.personId !== r.self.id)}
                    <span class="transaction-tag tag-amber">
                      {t.splits
                        .map((s) => `${s.personId === r.self.id ? 'Eu' : nameOf(r.people, s.personId)} ${formatBRL(s.amountCents)}`)
                        .join(' · ')}
                    </span>
                  {/if}
                </div>
              </div>
            </div>
            <span class="transaction-secondary tx-date">{formatDate(t.date)}</span>
            <div>
              {#if t.status === 'pending'}
                <span class="status">Pendente</span>
              {:else if t.installmentCount && t.installmentCount > 1}
                <span class="transaction-tag">{t.installmentNumber}/{t.installmentCount}x</span>
              {:else}
                <span class="tx-confirmed">Confirmado</span>
              {/if}
            </div>
            <div class="transaction-amount {kind === 'income' ? 'positive' : kind === 'transfer' ? 'accent' : 'negative'}">
              {formatBRL(signed(t))}
            </div>
            <div class="transaction-actions">
              {#if t.type !== 'invoice_payment' && t.type !== 'transfer'}
                <button type="button" class="icon-button" title="Editar lançamento" onclick={() => (editing = t)}>
                  <Icon name="edit" size={15} /><span class="sr-only">Editar {t.description}</span>
                </button>
              {/if}
              <button type="button" class="icon-button danger" title="Excluir lançamento" onclick={() => (deleting = t)}>
                <Icon name="trash" size={15} /><span class="sr-only">Excluir {t.description}</span>
              </button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  <button type="button" class="fab" aria-label="Adicionar lançamento" onclick={() => (creating = true)} disabled={!refs}>
    <Icon name="plus" size={24} />
  </button>
  </div>
</section>

{#if (creating || editing) && refs}
  <Modal
    title={editing ? 'Editar Lançamento' : 'Novo Lançamento'}
    subtitle="Informe os dados para registrar o movimento"
    onclose={() => {
      creating = false;
      editing = null;
    }}
  >
    <TransactionForm
      {api}
      {refs}
      {editing}
      onsaved={() => {
        creating = false;
        editing = null;
        void load();
      }}
      oncancel={() => {
        creating = false;
        editing = null;
      }}
    />
  </Modal>
{/if}

{#if deleting}
  {@const d = deleting}
  <Modal title="Excluir lançamento" onclose={() => (deleting = null)}>
    <p>Excluir “{d.description}” ({formatBRL(d.amountCents)})?</p>
    {#if actionError}<p class="error-text" role="alert">{actionError}</p>{/if}
    <div class="actions wrap">
      <button type="button" class="button ghost" onclick={() => (deleting = null)}>Cancelar</button>
      {#if d.installmentGroupId}
        <button type="button" class="button danger" onclick={() => remove('this')}>Só esta</button>
        <button type="button" class="button danger" onclick={() => remove('following')}
          >Esta e as próximas</button
        >
        <button type="button" class="button danger" onclick={() => remove('all')}>Todas</button>
      {:else}
        <button type="button" class="button danger" onclick={() => remove('this')}>Excluir</button>
      {/if}
    </div>
  </Modal>
{/if}
