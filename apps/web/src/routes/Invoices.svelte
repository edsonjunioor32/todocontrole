<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Logo from '../components/Logo.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import {
    centsToInput,
    errorMessage,
    formatBRL,
    formatDate,
    formatMonth,
    INVOICE_STATUS_LABEL,
    currentMonth,
    today,
    TYPE_LABEL,
  } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { InvoiceDetail, InvoiceSummary } from '../lib/types.ts';

  let refs = $state<Refs | null>(null);
  let cardId = $state('');
  let list = $state<InvoiceSummary[]>([]);
  let selectedId = $state('');
  let detail = $state<InvoiceDetail | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let detailLoading = $state(false);
  let detailError = $state<string | null>(null);
  let msg = $state<string | null>(null);
  let actionError = $state<string | null>(null);

  let closingDate = $state('');
  let dueDate = $state('');
  let payAmount = $state('');
  let payAccount = $state('');
  let payDate = $state(today());
  let billing = $state<{ personId: string; text: string } | null>(null);

  function invoiceOrder(a: InvoiceSummary, b: InvoiceSummary): number {
    return (
      a.invoice.referenceMonth.localeCompare(b.invoice.referenceMonth) ||
      a.invoice.dueDate.localeCompare(b.invoice.dueDate) ||
      a.invoice.id.localeCompare(b.invoice.id)
    );
  }

  function defaultInvoiceId(invoices: InvoiceSummary[], month: string): string {
    const current = invoices.find((invoice) => invoice.invoice.referenceMonth === month);
    if (current) return current.invoice.id;

    const ordered = [...invoices].sort(invoiceOrder);
    const nextOpen = ordered.find(
      (invoice) => invoice.status !== 'paid' && invoice.invoice.referenceMonth >= month,
    );
    if (nextOpen) return nextOpen.invoice.id;

    const mostRecentOpen = [...ordered].reverse().find((invoice) => invoice.status !== 'paid');
    return mostRecentOpen?.invoice.id ?? ordered.at(-1)?.invoice.id ?? '';
  }

  async function loadList() {
    loading = true;
    error = null;
    try {
      if (!refs) {
        refs = await loadRefs(api);
        cardId = cardId || refs.cards[0]?.id || '';
        payAccount = refs.accounts[0]?.id ?? '';
      }
      list = cardId ? await api.invoices.list(cardId) : [];
      if (!list.some((i) => i.invoice.id === selectedId)) {
        selectedId = defaultInvoiceId(list, currentMonth());
      }
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  async function loadDetail(id: string) {
    if (!id) {
      detail = null;
      return;
    }
    detailLoading = true;
    detailError = null;
    billing = null;
    try {
      const d = await api.invoices.get(id);
      setDetail(d);
    } catch (err) {
      detailError = errorMessage(err);
    } finally {
      detailLoading = false;
    }
  }

  function setDetail(d: InvoiceDetail) {
    detail = d;
    closingDate = d.invoice.closingDate;
    dueDate = d.invoice.dueDate;
    payAmount = d.payableCents > 0 ? centsToInput(d.payableCents) : '';
  }

  $effect(() => {
    void cardId;
    untrack(() => void loadList());
  });
  $effect(() => {
    const id = selectedId;
    untrack(() => void loadDetail(id));
  });

  async function act(label: string, fn: () => Promise<unknown>) {
    msg = null;
    actionError = null;
    try {
      await fn();
      msg = label;
      await loadList();
      await loadDetail(selectedId);
    } catch (err) {
      actionError = errorMessage(err);
    }
  }

  function adjust(e: SubmitEvent) {
    e.preventDefault();
    if (!detail) return;
    const d = detail;
    void act('Datas da fatura ajustadas.', () =>
      api.invoices.adjust(d.invoice.id, { closingDate, dueDate }),
    );
  }

  function pay(e: SubmitEvent) {
    e.preventDefault();
    if (!detail) return;
    const cents = parseMoney(payAmount);
    if (cents === null || cents <= 0) return void (actionError = 'Valor de pagamento inválido');
    if (!payAccount) return void (actionError = 'Escolha a conta de pagamento');
    const id = detail.invoice.id;
    void act('Pagamento registrado.', () =>
      api.invoices.pay(id, { amountCents: cents, accountId: payAccount, date: payDate }),
    );
  }

  function close() {
    if (!detail) return;
    const id = detail.invoice.id;
    void act('Fatura fechada e recebíveis gerados.', () => api.invoices.close(id));
  }

  function move(txId: string, invoiceId: string) {
    if (!invoiceId) return;
    void act('Lançamento movido.', () => api.transactions.update(txId, { invoiceId }));
  }

  async function showBilling(personId: string) {
    if (!detail) return;
    actionError = null;
    try {
      const r = await api.invoices.billing(detail.invoice.id, personId);
      billing = { personId, text: r.text };
    } catch (err) {
      actionError = errorMessage(err);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      msg = 'Resumo copiado.';
    } catch {
      actionError = 'Não foi possível copiar; selecione o texto manualmente.';
    }
  }
</script>

<section class="page" aria-labelledby="inv-title">
  <Topbar id="inv-title" title="Faturas de Cartão" subtitle="Compras organizadas pelo mês em que aparecem na fatura" />
  <div class="content">

  {#if refs && refs.cards.length > 0}
    <section class="card invoice-intro">
      <div>
        <div class="eyebrow">Visão de faturas</div>
        <h2>Escolha o cartão e acompanhe o ciclo</h2>
        <p>Compras, parcelas, pagamentos e valores de terceiros permanecem organizados pelo mês de vencimento.</p>
      </div>
      <div class="section-actions">
        <label class="field filter-field"><span>Cartão</span><select bind:value={cardId}>{#each refs.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select></label>
        <label class="field filter-field"><span>Fatura</span><select bind:value={selectedId} disabled={list.length === 0}>{#each list as i (i.invoice.id)}<option value={i.invoice.id}>{formatMonth(i.invoice.referenceMonth)} · {INVOICE_STATUS_LABEL[i.status]} · {formatBRL(i.totalCents)}</option>{/each}</select></label>
      </div>
    </section>
  {/if}

  <Status
    {loading}
    {error}
    empty={!!refs && (refs.cards.length === 0 || list.length === 0)}
    emptyText={refs && refs.cards.length === 0
      ? 'Cadastre um cartão para ver faturas.'
      : 'Nenhuma fatura para este cartão.'}
    onretry={loadList}
  />

  {#if !loading && !error && refs && list.length > 0}
    {@const r = refs}
    <Status loading={detailLoading} error={detailError} onretry={() => loadDetail(selectedId)} />
    {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
    {#if actionError}<p class="error-text" role="alert">{actionError}</p>{/if}

    {#if detail && !detailLoading}
      {@const d = detail}
      {@const card = r.cards.find((c) => c.id === d.invoice.cardId)}
      <div class="invoice-grid">
        <article class="card section invoice-card">
          <div class="section-heading">
            <div class="card-main">
              <Logo name={card?.name ?? ''} color={card?.color} brand={card?.brand ?? null} />
              <div>
                <h2>{nameOf(r.cards, d.invoice.cardId)}</h2>
                <p>
                  {formatMonth(d.invoice.referenceMonth)} · Fecha {formatDate(d.invoice.closingDate)} ({d.daysToClosing}
                  dias) · Vence {formatDate(d.invoice.dueDate)} ({d.daysToDue} dias)
                </p>
              </div>
            </div>
            <span class="badge {d.status}">{INVOICE_STATUS_LABEL[d.status]}</span>
          </div>
          <div class="invoice-summary">
            <div><span class="label">Total da fatura</span><strong class="value negative">{formatBRL(d.totalCents)}</strong></div>
            <div><span class="label">Minha parte</span><strong class="value">{formatBRL(d.ownerCents)}</strong></div>
            <div><span class="label">Terceiros</span><strong class="value">{formatBRL(d.totalCents - d.ownerCents)}</strong></div>
          </div>
          <div class="invoice-summary">
            <div><span class="label">Pago</span><strong class="value positive">{formatBRL(d.paidCents)}</strong></div>
            <div><span class="label">Falta pagar</span><strong class="value">{formatBRL(d.payableCents)}</strong></div>
            <div><span class="label">Limite disponível</span><strong class="value">{formatBRL(d.limitAvailableCents)}</strong></div>
          </div>
          {#if card && card.limitCents > 0}
            {@const pct = Math.min(100, Math.max(0, ((card.limitCents - d.limitAvailableCents) / card.limitCents) * 100))}
            <div class="progress {pct > 85 ? 'red' : 'indigo'}"><span style:width="{pct}%"></span></div>
            <div class="budget-meta">
              <span>Limite: {formatBRL(card.limitCents)} · {Math.round(pct)}% utilizado</span>
              {#if d.invoice.carriedBalanceCents !== 0}<span>Saldo anterior {formatBRL(d.invoice.carriedBalanceCents)}</span>{/if}
            </div>
          {/if}
        </article>

        <article class="card section">
          <div class="section-heading"><div><h2>Por pessoa</h2><p>Minha parte e valores compartilhados</p></div></div>
          <ul class="plain">
            {#each d.byPerson as p (p.personId)}
              <li>
                <span>{p.personId === r.self.id ? 'Eu' : nameOf(r.people, p.personId)}</span>
                <span>
                  <strong>{formatBRL(p.amountCents)}</strong>
                  {#if p.personId !== r.self.id}
                    <button type="button" class="button ghost small" onclick={() => showBilling(p.personId)}
                      >Cobrança <span class="sr-only">de {nameOf(r.people, p.personId)}</span></button
                    >
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
          {#if billing}
            {@const b = billing}
            <label class="field">
              <span>Resumo para {nameOf(r.people, b.personId)}</span>
              <textarea readonly rows="6" value={b.text}></textarea>
            </label>
            <button type="button" class="button" onclick={() => copy(b.text)}>Copiar resumo</button>
          {/if}
        </article>

        <article class="card section">
          <div class="section-heading"><div><h2>Ajustar datas</h2><p>Altere fechamento e vencimento desta fatura</p></div></div>
          <form class="form" onsubmit={adjust}>
            <div class="row">
              <label class="field"
                ><span>Fechamento</span><input type="date" bind:value={closingDate} required /></label
              >
              <label class="field"
                ><span>Vencimento</span><input type="date" bind:value={dueDate} required /></label
              >
            </div>
            <button type="submit" class="button">Salvar datas</button>
          </form>
        </article>

        <article class="card section">
          <div class="section-heading"><div><h2>Registrar pagamento</h2><p>Baixe a fatura pela conta selecionada</p></div></div>
          <form class="form" onsubmit={pay}>
            <label class="field">
              <span>Valor (R$)</span>
              <input inputmode="decimal" bind:value={payAmount} placeholder="0,00" required />
            </label>
            <div class="row">
              <label class="field">
                <span>Conta</span>
                <select bind:value={payAccount} required>
                  {#each r.accounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
                </select>
              </label>
              <label class="field"
                ><span>Data</span><input type="date" bind:value={payDate} required /></label
              >
            </div>
            <p class="muted small">Pagamento parcial: o restante passa para a próxima fatura.</p>
            <div class="actions wrap">
              <button type="submit" class="button primary">Pagar</button>
              {#if d.status === 'open'}
                <button type="button" class="button" onclick={close}>Fechar fatura</button>
              {/if}
            </div>
          </form>
        </article>
      </div>

      <section class="card section invoice-card invoice-transactions">
        <div class="invoice-list-heading">
          <strong>Lançamentos desta fatura</strong>
          <span>{d.items.length} {d.items.length === 1 ? 'compra' : 'compras'}</span>
        </div>
        {#if d.items.length === 0}
          <div class="empty">Nenhuma compra lançada para esta fatura.</div>
        {:else}
          <ul class="transaction-list" role="list">
            {#each d.items as it (it.id)}
              {@const kind = it.type === 'expense' ? 'expense' : it.type === 'refund' ? 'income' : 'transfer'}
              <li class="transaction-row">
                <div class="transaction-description">
                  <span class="transaction-icon {kind}"><Icon name={kind} size={18} /></span>
                  <div class="transaction-text">
                    <strong>{it.description}</strong>
                    <div class="transaction-meta">
                      <span class="transaction-tag">{it.categoryId ? nameOf(r.categories, it.categoryId) : TYPE_LABEL[it.type]}</span>
                      {#if it.installmentCount && it.installmentCount > 1}
                        <span class="transaction-tag">{it.installmentNumber}/{it.installmentCount}x</span>
                      {/if}
                    </div>
                  </div>
                </div>
                <span class="transaction-secondary tx-date">{formatDate(it.date)}</span>
                <div>
                  {#if it.status === 'pending'}<span class="status">Pendente</span>{:else}<span class="tx-confirmed">Confirmado</span>{/if}
                </div>
                <div class="transaction-amount {kind === 'income' ? 'positive' : 'negative'}">
                  {formatBRL(it.type === 'expense' ? -it.amountCents : it.amountCents)}
                </div>
                <div class="transaction-actions">
                  {#if it.type === 'expense' || it.type === 'refund'}
                    <label class="field inline">
                      <span class="sr-only">Mover “{it.description}” para a fatura</span>
                      <select onchange={(e) => move(it.id, e.currentTarget.value)}>
                        <option value="">Mover para…</option>
                        {#each list.filter((x) => x.invoice.id !== d.invoice.id) as x (x.invoice.id)}
                          <option value={x.invoice.id}>{formatMonth(x.invoice.referenceMonth)}</option>
                        {/each}
                      </select>
                    </label>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {/if}
  </div>
</section>
