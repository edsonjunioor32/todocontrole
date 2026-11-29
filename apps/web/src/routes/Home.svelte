<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/Modal.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { currentMonth, errorMessage, formatBRL, formatDate, formatMonth, today } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import {
    accountBalances,
    nextMonthProjection,
    openInvoices,
    owedByPerson,
    ownerSpend,
  } from '../lib/summary.ts';
  import type { InvoiceSummary, Receivable, Transaction } from '../lib/types.ts';
  import { INVOICE_STATUS_LABEL } from '../lib/format.ts';
  import TransactionForm from './TransactionForm.svelte';

  let loading = $state(true);
  let error = $state<string | null>(null);
  let refs = $state<Refs | null>(null);
  let txs = $state<Transaction[]>([]);
  let invoices = $state<InvoiceSummary[]>([]);
  let receivables = $state<Receivable[]>([]);
  let quick = $state(false);

  async function load() {
    loading = true;
    error = null;
    try {
      const [r, t, i, rc] = await Promise.all([
        loadRefs(api),
        api.transactions.list(),
        api.invoices.list(),
        api.receivables.list(),
      ]);
      refs = r;
      txs = t;
      invoices = i;
      receivables = rc;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  const month = currentMonth();
  const balances = $derived(refs ? accountBalances(refs.accounts, txs) : []);
  const totalBalance = $derived(balances.reduce((a, b) => a + b.balanceCents, 0));
  const spend = $derived(refs ? ownerSpend(txs, month, refs.self.id) : 0);
  const open = $derived(openInvoices(invoices));
  const owed = $derived([...owedByPerson(receivables).entries()]);
  const projection = $derived(refs ? nextMonthProjection(txs, invoices, refs.self.id, today()) : null);
</script>

<section class="page" aria-labelledby="home-title">
  <header class="page-head">
    <h1 id="home-title">Início</h1>
    <button type="button" class="btn primary" onclick={() => (quick = true)} disabled={!refs}>
      + Lançamento rápido
    </button>
  </header>

  <Status {loading} {error} onretry={load} />

  {#if !loading && !error && refs}
    {@const r = refs}
    <div class="grid">
      <article class="panel">
        <h2>Saldo nas contas</h2>
        <p class="big">{formatBRL(totalBalance)}</p>
        {#if balances.length === 0}
          <p class="muted">Nenhuma conta cadastrada.</p>
        {:else}
          <ul class="plain">
            {#each balances as b (b.account.id)}
              <li>
                <span>{b.account.name}</span>
                <span>
                  <strong>{formatBRL(b.balanceCents)}</strong>
                  {#if b.forecastCents !== b.balanceCents}
                    <small class="muted">previsto {formatBRL(b.forecastCents)}</small>
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </article>

      <article class="panel">
        <h2>Meus gastos em {formatMonth(month)}</h2>
        <p class="big">{formatBRL(spend)}</p>
        <p class="muted small">Somente a sua parte das despesas, já descontados estornos.</p>
      </article>

      <article class="panel">
        <h2>Faturas abertas</h2>
        {#if open.length === 0}
          <p class="muted">Nenhuma fatura em aberto.</p>
        {:else}
          <ul class="plain">
            {#each open as inv (inv.invoice.id)}
              <li class="stack">
                <div class="spread">
                  <strong>{nameOf(r.cards, inv.invoice.cardId)} · {formatMonth(inv.invoice.referenceMonth)}</strong>
                  <span class="badge {inv.status}">{INVOICE_STATUS_LABEL[inv.status]}</span>
                </div>
                <div class="spread small">
                  <span>Total {formatBRL(inv.totalCents)}</span>
                  <span>Minha parte {formatBRL(inv.ownerCents)}</span>
                  <span>Terceiros {formatBRL(inv.totalCents - inv.ownerCents)}</span>
                </div>
                <span class="muted small">vence {formatDate(inv.invoice.dueDate)}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </article>

      <article class="panel">
        <h2>Quanto cada pessoa deve</h2>
        {#if owed.length === 0}
          <p class="muted">Ninguém deve nada no momento.</p>
        {:else}
          <ul class="plain">
            {#each owed as [pid, cents] (pid)}
              <li><span>{nameOf(r.people, pid)}</span><strong>{formatBRL(cents)}</strong></li>
            {/each}
          </ul>
        {/if}
      </article>

      {#if projection}
        <article class="panel">
          <h2>Próximo mês ({formatMonth(projection.month)})</h2>
          <ul class="plain">
            <li><span>Total a pagar</span><strong>{formatBRL(projection.totalCents)}</strong></li>
            <li><span>Minha parte</span><strong>{formatBRL(projection.ownerCents)}</strong></li>
            <li><span>A receber</span><strong>{formatBRL(projection.receivableCents)}</strong></li>
          </ul>
        </article>
      {/if}
    </div>
  {/if}
</section>

{#if quick && refs}
  <Modal title="Lançamento rápido" onclose={() => (quick = false)}>
    <TransactionForm
      {api}
      refs={refs}
      onsaved={() => {
        quick = false;
        void load();
      }}
      oncancel={() => (quick = false)}
    />
  </Modal>
{/if}
