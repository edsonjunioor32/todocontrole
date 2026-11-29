<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from './Modal.svelte';
  import Status from './Status.svelte';
  import Logo from './Logo.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { errorMessage, formatBRL, formatDate, TYPE_LABEL } from '../lib/format.ts';
  import { nameOf, type Refs } from '../lib/refs.ts';
  import type { ReportGroupBy, Transaction } from '../lib/types.ts';

  interface Props {
    title: string;
    from: string;
    to: string;
    groupBy: ReportGroupBy;
    groupKey: string;
    refs?: Refs | null;
    /** Fonte alternativa (ex.: itens exatos de uma fatura). */
    loader?: (() => Promise<Transaction[]>) | undefined;
    onclose: () => void;
  }
  let { title, from, to, groupBy, groupKey, refs = null, loader, onclose }: Props = $props();

  let loading = $state(true);
  let error = $state<string | null>(null);
  let rows = $state<Transaction[]>([]);

  async function load() {
    loading = true;
    error = null;
    try {
      rows = loader
        ? await loader()
        : await api.reports.drilldown({ from, to, groupBy, key: groupKey });
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  const signed = (t: Transaction) => (t.type === 'expense' ? -t.amountCents : t.amountCents);
  const total = $derived(rows.reduce((a, t) => a + signed(t), 0));
  const origin = (t: Transaction) =>
    refs ? (t.cardId ? nameOf(refs.cards, t.cardId) : nameOf(refs.accounts, t.accountId)) : '';
</script>

<Modal {title} {onclose}>
  {#if !loader}<p class="muted small">{formatDate(from)} a {formatDate(to)}</p>{/if}
  <Status
    {loading}
    {error}
    empty={rows.length === 0}
    emptyText="Nenhum lançamento compõe este valor."
    onretry={load}
  />
  {#if !loading && !error && rows.length > 0}
    <p><strong>{rows.length}</strong> lançamento(s) · saldo {formatBRL(total)}</p>
    <ul class="list" aria-label="Lançamentos que compõem o valor">
      {#each rows as t (t.id)}
        <li class="item">
          {#if refs}<Logo name={origin(t)} size={38} />{/if}
          <div class="item-main">
            <strong>{t.description}</strong>
            <span class="muted small">
              {formatDate(t.date)} · {TYPE_LABEL[t.type] ?? t.type}
              {#if refs}· {nameOf(refs.categories, t.categoryId)} · {origin(t)}{/if}
              {#if t.status === 'pending'}· pendente{/if}
            </span>
          </div>
          <span class="item-side {signed(t) < 0 ? 'neg' : 'pos'}">{formatBRL(signed(t))}</span>
        </li>
      {/each}
    </ul>
  {/if}
</Modal>
