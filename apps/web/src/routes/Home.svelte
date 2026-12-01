<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import Icon from '../components/Icon.svelte';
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
    pct,
  } from '../lib/format.ts';
  import { monthRange, shiftMonth } from '../lib/periods.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import type { DashboardSummary, ReportGroupBy, Transaction } from '../lib/types.ts';
  import TransactionForm from './TransactionForm.svelte';

  const ACCOUNT_TYPE: Record<string, string> = {
    checking: 'Conta corrente',
    savings: 'Poupança',
    wallet: 'Carteira',
    investment: 'Investimentos',
  };

  let loading = $state(true);
  let error = $state<string | null>(null);
  let refs = $state<Refs | null>(null);
  let summary = $state<DashboardSummary | null>(null);
  let quick = $state(false);
  let month = $state(currentMonth());
  let latestLoad = 0;
  let drill = $state<{
    title: string;
    groupBy: ReportGroupBy;
    key: string;
    from: string;
    to: string;
    loader?: () => Promise<Transaction[]>;
  } | null>(null);

  async function load() {
    const request = ++latestLoad;
    loading = true;
    error = null;
    try {
      const [r, s] = await Promise.all([loadRefs(api), api.summary(month)]);
      if (request !== latestLoad) return;
      refs = r;
      summary = s;
    } catch (err) {
      if (request === latestLoad) error = errorMessage(err);
    } finally {
      if (request === latestLoad) loading = false;
    }
  }
  $effect(() => {
    void month;
    untrack(() => void load());
  });

  const totalBalance = $derived(summary?.accounts.reduce((a, b) => a + b.balanceCents, 0) ?? 0);

  function selectMonth(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(input.value) && input.value >= '0100-01') {
      month = input.value;
    } else {
      input.value = month;
    }
  }

  function moveMonth(delta: number) {
    month = shiftMonth(month, delta).padStart(7, '0');
  }

  function open(title: string, groupBy: ReportGroupBy, key: string, m = month) {
    drill = { title, groupBy, key, ...monthRange(m) };
  }

  function openSelfExpenses(m: string, selfId: string) {
    const range = monthRange(m);
    drill = {
      title: `Meus gastos em ${formatMonth(m)}`,
      groupBy: 'person',
      key: selfId,
      ...range,
      loader: async () => {
        const rows = await api.reports.drilldown({ ...range, groupBy: 'person', key: selfId });
        return rows
          .filter((row) => row.type === 'expense' || row.type === 'refund')
          .map((row) => ({
            ...row,
            amountCents: row.splits.length === 0
              ? row.amountCents
              : row.splits
                  .filter((split) => split.personId === selfId)
                  .reduce((total, split) => total + Math.abs(split.amountCents), 0),
          }));
      },
    };
  }

  const colorOf = (id: string, list: 'accounts' | 'cards') =>
    refs?.[list].find((x) => x.id === id)?.color ?? null;
  const brandOf = (id: string) => refs?.cards.find((c) => c.id === id)?.brand ?? null;
</script>

<section class="page" aria-labelledby="home-title">
  <Topbar id="home-title" title="Visão Geral" subtitle="Resumo consolidado do seu mês financeiro">
    <div class="month-navigation" role="group" aria-label="Navegação por mês">
      <button
        type="button"
        class="button primary month-arrow"
        aria-label="Mês anterior"
        disabled={month <= '0100-01'}
        onclick={() => moveMonth(-1)}
      ><span aria-hidden="true">‹</span></button>
      <input
        class="month-select"
        type="month"
        aria-label="Mês de referência"
        value={month}
        min="0100-01"
        max="9999-12"
        placeholder="AAAA-MM"
        onchange={selectMonth}
      />
      <button
        type="button"
        class="button primary month-arrow"
        aria-label="Próximo mês"
        disabled={month >= '9999-12'}
        onclick={() => moveMonth(1)}
      ><span aria-hidden="true">›</span></button>
    </div>
      <button type="button" class="button primary" onclick={() => (quick = true)} disabled={!refs}>
        <Icon name="plus" size={16} /><span>Novo Lançamento</span>
      </button>
  </Topbar>
  <div class="content">

  <Status {loading} {error} onretry={load} />

  {#if !loading && !error && summary && refs}
    {@const s = summary}
    {@const self = refs.self}
    {@const dueTotal = s.duePerPerson.reduce((a, p) => a + p.totalCents, 0)}
    {@const nextBase = s.nextMonth.totalCents || 1}
    <div class="grid summary-grid">
      <button
        type="button"
        class="card summary-card net-balance clickable-analytical"
        onclick={() => open(`Movimentos de ${formatMonth(s.month)}`, 'month', s.month)}
      >
        <span class="summary-card-header">
          <span class="label">Saldo Consolidado</span>
          <span class="summary-card-badge"><Icon name="wallet-vault" size={18} /></span>
        </span>
        <span class="value {totalBalance < 0 ? 'negative' : 'positive'}">{formatBRL(totalBalance)}</span>
        <span class="helper helper-row">
          <span><Icon name="check" size={13} /> Total em contas</span>
          <span class="analytical-hint">Ver analítico ↗</span>
        </span>
      </button>
      <button
        type="button"
        class="card summary-card income clickable-analytical"
        aria-controls="home-people"
        onclick={() => document.getElementById('home-people')?.focus()}
      >
        <span class="summary-card-header">
          <span class="label">Entradas e Recebíveis</span>
          <span class="summary-card-badge tone-teal"><Icon name="income-surge" size={18} /></span>
        </span>
        <span class="value positive">{formatBRL(dueTotal)}</span>
        <span class="helper helper-row">
          <span><Icon name="income" size={13} /> Valores a receber</span>
          <span class="analytical-hint">Ver por pessoa ↓</span>
        </span>
      </button>
      <div class="card summary-card limit">
        <div class="summary-card-header">
          <span class="label">Faturas em Aberto</span>
          <span class="summary-card-badge tone-indigo"><Icon name="credit-card" size={18} /></span>
        </div>
        <div class="value negative">{formatBRL(s.openInvoicesTotal.totalCents)}</div>
        <div class="helper helper-row">
          <span>Minha parte {formatBRL(s.openInvoicesTotal.ownerCents)}</span>
          <span>Terceiros {formatBRL(s.openInvoicesTotal.thirdPartyCents)}</span>
        </div>
      </div>
      <button
        type="button"
        class="card summary-card expense clickable-analytical"
        onclick={() => openSelfExpenses(s.month, self.id)}
      >
        <span class="summary-card-header">
          <span class="label">Despesas do Mês</span>
          <span class="summary-card-badge tone-red"><Icon name="expense-burn" size={18} /></span>
        </span>
        <span class="value negative">{formatBRL(s.selfSpendCents)}</span>
        <span class="helper helper-row">
          <span><Icon name="expense" size={13} /> Só a minha parte</span>
          <span class="analytical-hint">Ver analítico ↗</span>
        </span>
      </button>
    </div>

    <div class="grid alert-grid">
      <div class="alert-card clickable-analytical">
        <span class="alert-icon red"><Icon name="pending-alert" size={24} /></span>
        <div>
          <strong>{formatBRL(dueTotal)}</strong>
          <span>A receber de outras pessoas</span>
        </div>
      </div>
      <div class="alert-card clickable-analytical">
        <span class="alert-icon teal"><Icon name="bill-alert" size={24} /></span>
        <div>
          <strong>{formatBRL(s.nextMonth.ownerCents)}</strong>
          <span>Minha parte no próximo mês</span>
        </div>
      </div>
      <div class="alert-card clickable-analytical">
        <span class="alert-icon yellow"><Icon name="card-alert" size={24} /></span>
        <div>
          <strong>{s.openInvoices.length} {s.openInvoices.length === 1 ? 'fatura aberta' : 'faturas abertas'}</strong>
          <span>A receber no próximo mês: {formatBRL(s.nextMonth.receivableCents)}</span>
        </div>
      </div>
    </div>

    <div class="grid two-column">
      <section class="card section" aria-labelledby="home-accounts">
        <div class="section-heading">
          <div>
            <h2 id="home-accounts">Contas e Saldos</h2>
          <p>Patrimônio distribuído por instituição</p>
          </div>
          <a class="button small outline" href="#/registry">Ver todas <Icon name="arrow-right" size={13} /></a>
        </div>
        {#if s.accounts.length === 0}
          <div class="empty">Nenhuma conta cadastrada.</div>
        {:else}
          <div class="account-list">
            {#each s.accounts as a (a.id)}
              <button
                type="button"
                class="account-row clickable-analytical"
                onclick={() => open(`Movimentos de ${a.name}`, 'account', a.id)}
              >
                <span class="account-main">
                  <Logo name={a.name} color={colorOf(a.id, 'accounts')} />
                  <span><strong>{a.name}</strong><span>{ACCOUNT_TYPE[a.type]}</span></span>
                </span>
                <span class="row-value">
                  <strong class={a.balanceCents < 0 ? 'negative' : ''}>{formatBRL(a.balanceCents)}</strong>
                  <span>
                    {#if a.projectedCents !== a.balanceCents}previsto {formatBRL(a.projectedCents)}{:else}saldo disponível{/if}
                  </span>
                </span>
              </button>
            {/each}
          </div>
        {/if}
      </section>

      <section class="card section" aria-labelledby="home-invoices">
        <div class="section-heading">
          <div>
            <h2 id="home-invoices">Faturas Abertas</h2>
          <p>Faturas e utilização do limite</p>
          </div>
          <a class="button small outline" href="#/invoices">Gerenciar <Icon name="arrow-right" size={13} /></a>
        </div>
        {#if s.openInvoices.length === 0}
          <div class="empty">Nenhuma fatura em aberto.</div>
        {:else}
          <div class="card-list">
            {#each s.openInvoices as inv (inv.invoiceId)}
              {@const limit = refs.cards.find((c) => c.id === inv.cardId)?.limitCents ?? 0}
              {@const usage = pct(inv.totalCents, limit)}
              <button
                type="button"
                class="card-row card-row-stack clickable-analytical"
                onclick={() =>
                  (drill = {
                    title: `Fatura ${inv.cardName} · ${formatMonth(inv.referenceMonth)}`,
                    groupBy: 'card',
                    key: inv.cardId,
                    ...monthRange(inv.referenceMonth),
                    loader: async () => (await api.invoices.get(inv.invoiceId)).items as Transaction[],
                  })}
              >
                <span class="row-line">
                  <span class="card-main">
                    <Logo name={inv.cardName} color={colorOf(inv.cardId, 'cards')} brand={brandOf(inv.cardId)} />
                    <span>
                      <strong>{inv.cardName}</strong>
                      <span>{formatMonth(inv.referenceMonth)} · vence {formatDate(inv.dueDate)}</span>
                    </span>
                  </span>
                  <span class="row-value">
                    <strong class="negative">{formatBRL(inv.totalCents)}</strong>
                    <span class="status status-{inv.status}">{INVOICE_STATUS_LABEL[inv.status]}</span>
                  </span>
                </span>
                <span class="progress {usage > 85 ? 'red' : 'indigo'}"><span style:width="{usage}%"></span></span>
                <span class="budget-meta">
                  <span>Minha parte {formatBRL(inv.ownerCents)}</span>
                  <span>Terceiros {formatBRL(inv.thirdPartyCents)}</span>
                </span>
              </button>
            {/each}
          </div>
        {/if}
      </section>
    </div>

    <div class="grid two-column">
      <section id="home-people" class="card section" aria-labelledby="home-people-title" tabindex="-1">
        <div class="section-heading">
          <div>
            <h2 id="home-people-title">Quanto Cada Pessoa Deve</h2>
            <p>Recebíveis e faturas abertas de terceiros</p>
          </div>
          <a class="button small outline" href="#/people">Pessoas <Icon name="arrow-right" size={13} /></a>
        </div>
        {#if s.duePerPerson.length === 0}
          <div class="empty">Ninguém deve nada no momento.</div>
        {:else}
          <div class="budget-list">
            {#each s.duePerPerson as p (p.personId)}
              <button
                type="button"
                class="budget-row clickable-analytical"
                onclick={() => open(`Parte de ${p.name} em ${formatMonth(s.month)}`, 'person', p.personId)}
              >
                <span class="budget-row-top">
                  <strong>{p.name}</strong>
                  <span>{formatBRL(p.totalCents)}</span>
                </span>
                <span class="budget-meta">
                  <span>Recebíveis {formatBRL(p.receivablesCents)}</span>
                  <span>Faturas {formatBRL(p.openInvoicesCents)}</span>
                </span>
              </button>
            {/each}
          </div>
        {/if}
      </section>

      <section class="card section" aria-labelledby="home-next">
        <div class="section-heading">
          <div>
            <h2 id="home-next">Próximo Mês</h2>
            <p>Previsão para {formatMonth(s.nextMonth.month)}</p>
          </div>
          <a class="button small outline" href="#/planning">Planejar <Icon name="arrow-right" size={13} /></a>
        </div>
        <div class="budget-list">
          <div class="budget-row">
            <div class="budget-row-top">
              <strong>Total a pagar</strong><span class="negative">{formatBRL(s.nextMonth.totalCents)}</span>
            </div>
            <div class="progress red"><span style:width="100%"></span></div>
          </div>
          <div class="budget-row">
            <div class="budget-row-top"><strong>Minha parte</strong><span>{formatBRL(s.nextMonth.ownerCents)}</span></div>
            <div class="progress indigo">
              <span style:width="{pct(s.nextMonth.ownerCents, nextBase)}%"></span>
            </div>
          </div>
          <div class="budget-row">
            <div class="budget-row-top">
              <strong>A receber</strong><span class="positive">{formatBRL(s.nextMonth.receivableCents)}</span>
            </div>
            <div class="progress teal">
              <span style:width="{pct(s.nextMonth.receivableCents, nextBase)}%"></span>
            </div>
          </div>
        </div>
      </section>
    </div>
  {/if}
  <button type="button" class="fab" aria-label="Adicionar lançamento" onclick={() => (quick = true)} disabled={!refs}>
    <Icon name="plus" size={24} />
  </button>
  </div>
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

<style>
  .month-navigation {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .month-arrow {
    min-width: 40px;
    height: 40px;
    padding: 0;
    font-size: 1.375rem;
  }

  @media (max-width: 480px) {
    .page :global(.topbar-actions) {
      display: flex;
    }
  }
</style>

{#if quick && refs}
  <Modal title="Novo Lançamento" subtitle="Informe os dados para registrar o movimento" onclose={() => (quick = false)}>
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
