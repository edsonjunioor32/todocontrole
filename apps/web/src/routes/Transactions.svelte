<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/Modal.svelte';
  import Logo from '../components/Logo.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { currentMonth, errorMessage, formatBRL, formatDate, TYPE_LABEL } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { Transaction } from '../lib/types.ts';
  import TransactionForm from './TransactionForm.svelte';

  let month = $state(currentMonth());
  let accountId = $state('');
  let cardId = $state('');
  let personId = $state('');
  let refs = $state<Refs | null>(null);
  let txs = $state<Transaction[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let editing = $state<Transaction | null>(null);
  let creating = $state(false);
  let deleting = $state<Transaction | null>(null);
  let actionError = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      const [r, t] = await Promise.all([
        refs ? Promise.resolve(refs) : loadRefs(api),
        api.transactions.list({ month: month || undefined, cardId: cardId || undefined }),
      ]);
      refs = r;
      txs = t;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void month;
    void cardId;
    untrack(() => void load());
  });

  const visible = $derived(
    txs.filter(
      (t) =>
        (!accountId || t.accountId === accountId) &&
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

  const signed = (t: Transaction) =>
    t.type === 'income' || t.type === 'refund' ? t.amountCents : -t.amountCents;
</script>

<section class="page" aria-labelledby="tx-title">
  <header class="page-head">
    <h1 id="tx-title">Lançamentos</h1>
    <button type="button" class="btn primary" onclick={() => (creating = true)} disabled={!refs}>
      + Novo
    </button>
  </header>

  <form class="filters" aria-label="Filtros" onsubmit={(e) => e.preventDefault()}>
    <label class="field">
      <span>Mês</span>
      <input type="month" bind:value={month} />
    </label>
    <label class="field">
      <span>Conta</span>
      <select bind:value={accountId}>
        <option value="">Todas</option>
        {#each refs?.accounts ?? [] as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>Cartão</span>
      <select bind:value={cardId}>
        <option value="">Todos</option>
        {#each refs?.cards ?? [] as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>Pessoa</span>
      <select bind:value={personId}>
        <option value="">Todas</option>
        {#each refs?.people ?? [] as p (p.id)}<option value={p.id}>{p.isSelf ? 'Eu' : p.name}</option
          >{/each}
      </select>
    </label>
  </form>

  <Status
    {loading}
    {error}
    empty={visible.length === 0}
    emptyText="Nenhum lançamento para os filtros escolhidos."
    onretry={load}
  />

  {#if !loading && !error && refs && visible.length > 0}
    {@const r = refs}
    <ul class="list">
      {#each visible as t (t.id)}
        <li class="item">
          {#if t.cardId}
            {@const c = r.cards.find((x) => x.id === t.cardId)}
            <Logo name={c?.name ?? ''} color={c?.color} brand={c?.brand ?? null} size={32} />
          {:else}
            {@const a = r.accounts.find((x) => x.id === t.accountId)}
            <Logo name={a?.name ?? ''} color={a?.color} size={32} />
          {/if}
          <div class="item-main">
            <strong>{t.description}</strong>
            <span class="muted small">
              {formatDate(t.date)} · {TYPE_LABEL[t.type]} ·
              {t.cardId ? nameOf(r.cards, t.cardId) : nameOf(r.accounts, t.accountId)}
              {#if t.installmentCount && t.installmentCount > 1}
                · {t.installmentNumber}/{t.installmentCount}{/if}
              {#if t.status === 'pending'} · <em>pendente</em>{/if}
              {#if t.categoryId} · {nameOf(r.categories, t.categoryId)}{/if}
            </span>
            {#if t.splits.some((s) => s.personId !== r.self.id)}
              <span class="muted small">
                {t.splits
                  .map((s) => `${s.personId === r.self.id ? 'Eu' : nameOf(r.people, s.personId)} ${formatBRL(s.amountCents)}`)
                  .join(' · ')}
              </span>
            {/if}
          </div>
          <div class="item-side">
            <strong class={signed(t) < 0 ? 'neg' : 'pos'}>{formatBRL(signed(t))}</strong>
            {#if t.type !== 'invoice_payment' && t.type !== 'transfer'}
              <button type="button" class="btn ghost sm" onclick={() => (editing = t)}
                >Editar <span class="sr-only">{t.description}</span></button
              >
            {/if}
            <button type="button" class="btn ghost sm danger" onclick={() => (deleting = t)}
              >Excluir <span class="sr-only">{t.description}</span></button
            >
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if (creating || editing) && refs}
  <Modal
    title={editing ? 'Editar lançamento' : 'Novo lançamento'}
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
      <button type="button" class="btn ghost" onclick={() => (deleting = null)}>Cancelar</button>
      {#if d.installmentGroupId}
        <button type="button" class="btn danger" onclick={() => remove('this')}>Só esta</button>
        <button type="button" class="btn danger" onclick={() => remove('following')}
          >Esta e as próximas</button
        >
        <button type="button" class="btn danger" onclick={() => remove('all')}>Todas</button>
      {:else}
        <button type="button" class="btn danger" onclick={() => remove('this')}>Excluir</button>
      {/if}
    </div>
  </Modal>
{/if}
