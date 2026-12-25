<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import Topbar from '../components/Topbar.svelte';
  import { onMount } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import ClosedInvoiceConfirmation from '../components/ClosedInvoiceConfirmation.svelte';
  import Logo from '../components/Logo.svelte';
  import Modal from '../components/Modal.svelte';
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
  import { createPaymentSubmitter } from '../lib/payment-attempts.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { InvoiceDetail, InvoiceSummary, Transaction } from '../lib/types.ts';
  import TransactionForm from './TransactionForm.svelte';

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
  let paymentPending = $state(false);
  type BillingSummary = { personId: string; text: string };
  let billing = $state<BillingSummary | null>(null);
  type InvoiceItem = InvoiceDetail['items'][number];
  type DeleteTarget = { invoice: InvoiceDetail; item: InvoiceItem };
  let editing = $state<Transaction | null>(null);
  let editLoadingId = $state<string | null>(null);
  let deleting = $state<DeleteTarget | null>(null);
  let deletePendingScope = $state<'this' | 'following' | 'all' | null>(null);
  let deleteBusy = $state(false);
  let deleteError = $state<string | null>(null);
  const submitPayment = createPaymentSubmitter(api.invoices.pay);

  let listRequest = 0;
  let detailRequest = 0;
  let billingRequest = 0;
  let editRequest = 0;
  let deleteRequest = 0;
  let selectionVersion = 0;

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
    const request = ++listRequest;
    loading = true;
    error = null;
    try {
      if (!refs) {
        const loadedRefs = await loadRefs(api);
        if (request !== listRequest) return;
        refs = loadedRefs;
        cardId = refs.cards[0]?.id ?? '';
        payAccount = refs.accounts[0]?.id ?? '';
      }
      const invoices = cardId ? await api.invoices.list(cardId) : [];
      if (request !== listRequest) return;
      list = invoices;
      if (!list.some((i) => i.invoice.id === selectedId)) {
        selectInvoice(defaultInvoiceId(list, currentMonth()));
      }
    } catch (err) {
      if (request === listRequest) error = errorMessage(err);
    } finally {
      if (request === listRequest) loading = false;
    }
  }

  async function loadDetail() {
    const request = ++detailRequest;
    const id = selectedId;
    detail = null;
    detailLoading = !!id;
    detailError = null;
    billing = null;
    billingRequest++;
    if (!id) return;
    try {
      const d = await api.invoices.get(id);
      if (request !== detailRequest) return;
      setDetail(d);
    } catch (err) {
      if (request === detailRequest) detailError = errorMessage(err);
    } finally {
      if (request === detailRequest) detailLoading = false;
    }
  }

  function setDetail(d: InvoiceDetail) {
    detail = d;
    closingDate = d.invoice.closingDate;
    dueDate = d.invoice.dueDate;
    payAmount = d.payableCents > 0 ? centsToInput(d.payableCents) : '';
  }

  function selectCard(id: string) {
    if (id === cardId) return;
    cardId = id;
    list = [];
    selectInvoice('');
    void loadList();
  }

  function selectInvoice(id: string) {
    if (id === selectedId) return;
    selectionVersion++;
    editRequest++;
    deleteRequest++;
    selectedId = id;
    editing = null;
    editLoadingId = null;
    deleting = null;
    deletePendingScope = null;
    deleteBusy = false;
    deleteError = null;
    msg = null;
    actionError = null;
    void loadDetail();
  }

  onMount(() => {
    void loadList();
    return () => {
      selectionVersion++;
      listRequest++;
      detailRequest++;
      billingRequest++;
      editRequest++;
      deleteRequest++;
    };
  });

  function canAct(d: InvoiceDetail | null | undefined): d is InvoiceDetail {
    return (
      d != null &&
      !loading &&
      !error &&
      detail === d &&
      d.invoice.id === selectedId &&
      d.invoice.cardId === cardId
    );
  }

  async function act(d: InvoiceDetail, label: string, fn: () => Promise<unknown>) {
    if (!canAct(d)) return;
    const selection = selectionVersion;
    msg = null;
    actionError = null;
    try {
      await fn();
      if (selection !== selectionVersion) return;
      msg = label;
      await loadList();
      if (selection === selectionVersion) await loadDetail();
    } catch (err) {
      if (selection === selectionVersion) actionError = errorMessage(err);
    }
  }

  function adjust(e: SubmitEvent, d: InvoiceDetail) {
    e.preventDefault();
    void act(d, 'Datas da fatura ajustadas.', () =>
      api.invoices.adjust(d.invoice.id, { closingDate, dueDate }),
    );
  }

  async function pay(e: SubmitEvent, d: InvoiceDetail) {
    e.preventDefault();
    if (paymentPending || !canAct(d)) return;
    const cents = parseMoney(payAmount);
    if (cents === null || cents <= 0) return void (actionError = 'Valor de pagamento inválido');
    if (!payAccount) return void (actionError = 'Escolha a conta de pagamento');
    const payment = { amountCents: cents, accountId: payAccount, date: payDate };
    paymentPending = true;
    try {
      await act(d, 'Pagamento registrado.', () => submitPayment(d.invoice.id, payment));
    } finally {
      paymentPending = false;
    }
  }

  function close(d: InvoiceDetail) {
    void act(d, 'Fatura fechada e recebíveis gerados.', () => api.invoices.close(d.invoice.id));
  }

  function move(d: InvoiceDetail, txId: string, invoiceId: string) {
    if (!invoiceId) return;
    void act(d, 'Lançamento movido.', () => api.transactions.update(txId, { invoiceId }));
  }

  async function openEdit(d: InvoiceDetail, txId: string) {
    if (!canAct(d)) return;
    const request = ++editRequest;
    const selection = selectionVersion;
    editLoadingId = txId;
    actionError = null;
    try {
      const tx = await api.transactions.get(txId);
      if (request !== editRequest || selection !== selectionVersion || !canAct(d)) return;
      editing = tx;
    } catch (err) {
      if (request === editRequest && selection === selectionVersion) {
        actionError = errorMessage(err);
      }
    } finally {
      if (request === editRequest) editLoadingId = null;
    }
  }

  async function onEditSaved() {
    const selection = selectionVersion;
    editing = null;
    msg = 'Lançamento atualizado.';
    actionError = null;
    await loadList();
    if (selection === selectionVersion) await loadDetail();
  }

  function isClosedInvoice(d: InvoiceDetail) {
    return d.invoice.status !== 'open' || d.status !== 'open';
  }

  function openDelete(d: InvoiceDetail, item: InvoiceItem) {
    if (!canAct(d)) return;
    deleteRequest++;
    deleteError = null;
    deletePendingScope = null;
    deleteBusy = false;
    deleting = { invoice: d, item };
  }

  function closeDelete() {
    if (deleteBusy) return;
    deleteRequest++;
    deleting = null;
    deletePendingScope = null;
    deleteError = null;
  }

  function requestDeleteScope(scope: 'this' | 'following' | 'all') {
    if (!deleting || deleteBusy) return;
    deleteError = null;
    if (isClosedInvoice(deleting.invoice)) {
      deletePendingScope = scope;
      return;
    }
    void confirmDelete(scope);
  }

  function answerClosedDelete(confirmed: boolean) {
    if (!confirmed) {
      deletePendingScope = null;
      return;
    }
    const scope = deletePendingScope;
    deletePendingScope = null;
    if (scope) void confirmDelete(scope);
  }

  async function confirmDelete(scope: 'this' | 'following' | 'all') {
    if (!deleting || deleteBusy) return;
    const target = deleting;
    if (!canAct(target.invoice)) return;
    const request = ++deleteRequest;
    const selection = selectionVersion;
    deleteBusy = true;
    deleteError = null;
    try {
      const result = await api.transactions.remove(target.item.id, scope);
      if (request !== deleteRequest || selection !== selectionVersion) return;
      deleting = null;
      deletePendingScope = null;
      msg = result.deleted > 1 ? 'Lançamentos excluídos.' : 'Lançamento excluído.';
      actionError = null;
      await loadList();
      if (selection === selectionVersion) await loadDetail();
    } catch (err) {
      if (request === deleteRequest && selection === selectionVersion) {
        deleteError = errorMessage(err);
      }
    } finally {
      if (request === deleteRequest) deleteBusy = false;
    }
  }

  async function showBilling(d: InvoiceDetail, personId: string) {
    if (!canAct(d)) return;
    const request = ++billingRequest;
    billing = null;
    actionError = null;
    try {
      const r = await api.invoices.billing(d.invoice.id, personId);
      if (request === billingRequest) billing = { personId, text: r.text };
    } catch (err) {
      if (request === billingRequest) actionError = errorMessage(err);
    }
  }

  async function copy(d: InvoiceDetail, summary: BillingSummary) {
    if (!canAct(d) || billing !== summary) return;
    const request = billingRequest;
    try {
      await navigator.clipboard.writeText(summary.text);
      if (request === billingRequest) msg = 'Resumo copiado.';
    } catch {
      if (request === billingRequest) {
        actionError = 'Não foi possível copiar; selecione o texto manualmente.';
      }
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
        <label class="field filter-field"><span>Cartão</span><select value={cardId} onchange={(e) => selectCard(e.currentTarget.value)}>{#each refs.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select></label>
        <label class="field filter-field"><span>Fatura</span><select value={selectedId} onchange={(e) => selectInvoice(e.currentTarget.value)} disabled={list.length === 0}>{#each list as i (i.invoice.id)}<option value={i.invoice.id}>{formatMonth(i.invoice.referenceMonth)} · {INVOICE_STATUS_LABEL[i.status]} · {formatBRL(i.totalCents)}</option>{/each}</select></label>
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
    <Status loading={detailLoading} error={detailError} onretry={loadDetail} />
    {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
    {#if actionError}<p class="error-text" role="alert">{actionError}</p>{/if}

    {#if detail && canAct(detail)}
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
                    <button type="button" class="button ghost small" onclick={() => showBilling(d, p.personId)}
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
            <button type="button" class="button" onclick={() => copy(d, b)}>Copiar resumo</button>
          {/if}
        </article>

        <article class="card section">
          <div class="section-heading"><div><h2>Ajustar datas</h2><p>Altere fechamento e vencimento desta fatura</p></div></div>
          <form class="form" onsubmit={(e) => adjust(e, d)}>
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
          <form class="form" onsubmit={(e) => pay(e, d)}>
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
              <button type="submit" class="button primary" disabled={paymentPending}>Pagar</button>
              {#if d.status === 'open'}
                <button type="button" class="button" onclick={() => close(d)}>Fechar fatura</button>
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
                    <button
                      type="button"
                      class="icon-button"
                      title="Editar lançamento"
                      disabled={editLoadingId === it.id || deleteBusy}
                      onclick={() => openEdit(d, it.id)}
                    >
                      <Icon name="edit" size={15} /><span class="sr-only">Editar {it.description}</span>
                    </button>
                    <button
                      type="button"
                      class="icon-button danger"
                      title="Excluir lançamento"
                      disabled={editLoadingId === it.id || deleteBusy}
                      onclick={() => openDelete(d, it)}
                    >
                      <Icon name="trash" size={15} /><span class="sr-only">Excluir {it.description}</span>
                    </button>
                    <label class="field inline">
                      <span class="sr-only">Mover “{it.description}” para a fatura</span>
                      <select onchange={(e) => move(d, it.id, e.currentTarget.value)}>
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

{#if editing && refs}
  <Modal
    title="Editar Lançamento"
    subtitle="Altera apenas este lançamento (em parcelamentos, somente esta parcela)"
    onclose={() => (editing = null)}
  >
    <TransactionForm
      {api}
      {refs}
      {editing}
      onsaved={() => void onEditSaved()}
      oncancel={() => (editing = null)}
    />
  </Modal>
{/if}

{#if deleting}
  {@const target = deleting.item}
  <Modal title="Excluir lançamento" onclose={closeDelete}>
    <p>Excluir “{target.description}” ({formatBRL(target.amountCents)})?</p>
    {#if deleteError}<p class="error-text" role="alert">{deleteError}</p>{/if}
    <div class="actions wrap">
      <button type="button" class="button ghost" disabled={deleteBusy} onclick={closeDelete}
        >Cancelar</button
      >
      {#if target.installmentGroupId}
        <button
          type="button"
          class="button danger"
          disabled={deleteBusy}
          onclick={() => requestDeleteScope('this')}>Só esta</button
        >
        <button
          type="button"
          class="button danger"
          disabled={deleteBusy}
          onclick={() => requestDeleteScope('following')}>Esta e as próximas</button
        >
        <button
          type="button"
          class="button danger"
          disabled={deleteBusy}
          onclick={() => requestDeleteScope('all')}>Todas</button
        >
      {:else}
        <button
          type="button"
          class="button danger"
          disabled={deleteBusy}
          onclick={() => requestDeleteScope('this')}>Excluir</button
        >
      {/if}
    </div>
  </Modal>
{/if}

{#if deletePendingScope}
  <ClosedInvoiceConfirmation onanswer={answerClosedDelete} />
{/if}
