<script lang="ts">
  import { untrack } from 'svelte';
  import Drilldown from '../components/Drilldown.svelte';
  import Logo from '../components/Logo.svelte';
  import Modal from '../components/Modal.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import {
    currentMonth,
    errorMessage,
    formatBRL,
    formatDate,
    formatMonth,
    INVOICE_STATUS_LABEL,
  } from '../lib/format.ts';
  import { monthRange } from '../lib/periods.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import type { DashboardSummary, ReportGroupBy, Transaction } from '../lib/types.ts';
  import TransactionForm from './TransactionForm.svelte';

  let loading = $state(true);
  let error = $state<string | null>(null);
  let refs = $state<Refs | null>(null);
  let summary = $state<DashboardSummary | null>(null);
  let quick = $state(false);
  let month = $state(currentMonth());
  let drill = $state<{
    title: string;
    groupBy: ReportGroupBy;
    key: string;
    from: string;
    to: string;
    loader?: () => Promise<Transaction[]>;
  } | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      const [r, s] = await Promise.all([loadRefs(api), api.summary(month)]);
      refs = r;
      summary = s;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void month;
    untrack(() => void load());
  });

  const totalBalance = $derived(summary?.accounts.reduce((a, b) => a + b.balanceCents, 0) ?? 0);

  function open(title: string, groupBy: ReportGroupBy, key: string, m = month) {
    drill = { title, groupBy, key, ...monthRange(m) };
  }
  const colorOf = (id: string, list: 'accounts' | 'cards') =>
    refs?.[list].find((x) => x.id === id)?.color ?? null;
  const brandOf = (id: string) => refs?.cards.find((c) => c.id === id)?.brand ?? null;
</script>

<section class="page" aria-labelledby="home-title">
  <header class="page-head">
    <h1 id="home-title">Início</h1>
    <div class="actions wrap">
      <label class="field inline">
        <span>Mês</span>
        <input type="month" bind:value={month} />
      </label>
      <button type="button" class="btn primary" onclick={() => (quick = true)} disabled={!refs}>
        + Lançamento rápido
      </button>
    </div>
  </header>

  <Status {loading} {error} onretry={load} />

  {#if !loading && !error && summary && refs}
    {@const s = summary}
    {@const self = refs.self}
    <p class="muted small">Toque em um valor para ver os lançamentos que o compõem.</p>
    <div class="grid">
      <article class="panel">
        <h2>Saldo nas contas</h2>
        <p class="big">{formatBRL(totalBalance)}</p>
        {#if s.accounts.length === 0}
          <p class="muted">Nenhuma conta cadastrada.</p>
        {:else}
          <ul class="plain">
            {#each s.accounts as a (a.id)}
              <li>
                <button
                  type="button"
                  class="drill"
                  onclick={() => open(`Movimentos de ${a.name}`, 'account', a.id)}
                >
                  <span class="with-logo"><Logo name={a.name} color={colorOf(a.id, 'accounts')} size={28} />{a.name}</span>
                  <span>
                    <strong>{formatBRL(a.balanceCents)}</strong>
                    {#if a.projectedCents !== a.balanceCents}
                      <small class="muted">previsto {formatBRL(a.projectedCents)}</small>
                    {/if}
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </article>

      <article class="panel">
        <h2>Meus gastos em {formatMonth(s.month)}</h2>
        <button
          type="button"
          class="drill big"
          aria-label="Ver lançamentos dos meus gastos: {formatBRL(s.selfSpendCents)}"
          onclick={() => open(`Meus gastos em ${formatMonth(s.month)}`, 'person', self.id)}
        >
          {formatBRL(s.selfSpendCents)}
        </button>
        <p class="muted small">Somente a sua parte das despesas, já descontados estornos.</p>
      </article>

      <article class="panel">
        <h2>Faturas abertas</h2>
        {#if s.openInvoices.length === 0}
          <p class="muted">Nenhuma fatura em aberto.</p>
        {:else}
          <ul class="plain">
            {#each s.openInvoices as inv (inv.invoiceId)}
              <li class="stack">
                <button
                  type="button"
                  class="drill stack"
                  onclick={() =>
                    (drill = {
                      title: `Fatura ${inv.cardName} · ${formatMonth(inv.referenceMonth)}`,
                      groupBy: 'card',
                      key: inv.cardId,
                      ...monthRange(inv.referenceMonth),
                      loader: async () => (await api.invoices.get(inv.invoiceId)).items as Transaction[],
                    })}
                >
                  <span class="spread">
                    <span class="with-logo">
                      <Logo name={inv.cardName} color={colorOf(inv.cardId, 'cards')} brand={brandOf(inv.cardId)} size={28} />
                      <strong>{inv.cardName} · {formatMonth(inv.referenceMonth)}</strong>
                    </span>
                    <span class="badge {inv.status}">{INVOICE_STATUS_LABEL[inv.status]}</span>
                  </span>
                  <span class="spread small">
                    <span>Total {formatBRL(inv.totalCents)}</span>
                    <span>Minha parte {formatBRL(inv.ownerCents)}</span>
                    <span>Terceiros {formatBRL(inv.thirdPartyCents)}</span>
                  </span>
                  <span class="muted small">vence {formatDate(inv.dueDate)}</span>
                </button>
              </li>
            {/each}
          </ul>
          <p class="small">
            Soma: {formatBRL(s.openInvoicesTotal.totalCents)} · minha parte {formatBRL(
              s.openInvoicesTotal.ownerCents,
            )} · terceiros {formatBRL(s.openInvoicesTotal.thirdPartyCents)}
          </p>
        {/if}
      </article>

      <article class="panel">
        <h2>Quanto cada pessoa deve</h2>
        {#if s.duePerPerson.length === 0}
          <p class="muted">Ninguém deve nada no momento.</p>
        {:else}
          <ul class="plain">
            {#each s.duePerPerson as p (p.personId)}
              <li>
                <button
                  type="button"
                  class="drill"
                  onclick={() => open(`Parte de ${p.name} em ${formatMonth(s.month)}`, 'person', p.personId)}
                >
                  <span>{p.name}</span><strong>{formatBRL(p.totalCents)}</strong>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </article>

      <article class="panel">
        <h2>Próximo mês ({formatMonth(s.nextMonth.month)})</h2>
        <button
          type="button"
          class="drill"
          onclick={() =>
            open(`Lançamentos de ${formatMonth(s.nextMonth.month)}`, 'month', s.nextMonth.month, s.nextMonth.month)}
        >
          <span>Total a pagar</span><strong>{formatBRL(s.nextMonth.totalCents)}</strong>
        </button>
        <ul class="plain">
          <li><span>Minha parte</span><strong>{formatBRL(s.nextMonth.ownerCents)}</strong></li>
          <li><span>A receber</span><strong>{formatBRL(s.nextMonth.receivableCents)}</strong></li>
        </ul>
      </article>
    </div>
  {/if}
</section>

{#if drill}
  <Drilldown
    title={drill.title}
    from={drill.from}
    to={drill.to}
    groupBy={drill.groupBy}
    groupKey={drill.key}
    loader={drill.loader}
    {refs}
    onclose={() => (drill = null)}
  />
{/if}

{#if quick && refs}
  <Modal title="Lançamento rápido" onclose={() => (quick = false)}>
    <TransactionForm
      {api}
      {refs}
      onsaved={() => {
        quick = false;
        void load();
      }}
      oncancel={() => (quick = false)}
    />
  </Modal>
{/if}
