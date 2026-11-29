<script lang="ts">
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
        const firstOpen = list.find((i) => i.status !== 'paid') ?? list[0];
        selectedId = firstOpen?.invoice.id ?? '';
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
  <header class="page-head"><h1 id="inv-title">Faturas</h1></header>

  {#if refs && refs.cards.length > 0}
    <div class="filters">
      <label class="field">
        <span>Cartão</span>
        <select bind:value={cardId}>
          {#each refs.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Fatura</span>
        <select bind:value={selectedId} disabled={list.length === 0}>
          {#each list as i (i.invoice.id)}
            <option value={i.invoice.id}
              >{formatMonth(i.invoice.referenceMonth)} · {INVOICE_STATUS_LABEL[i.status]} · {formatBRL(
                i.totalCents,
              )}</option
            >
          {/each}
        </select>
      </label>
    </div>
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
      <div class="grid">
        <article class="panel">
          <div class="spread">
            <h2 class="with-logo">
              <Logo name={card?.name ?? ''} color={card?.color} brand={card?.brand ?? null} size={36} />
              {nameOf(r.cards, d.invoice.cardId)} · {formatMonth(d.invoice.referenceMonth)}
            </h2>
            <span class="badge {d.status}">{INVOICE_STATUS_LABEL[d.status]}</span>
          </div>
          <ul class="plain">
            <li><span>Total</span><strong>{formatBRL(d.totalCents)}</strong></li>
            <li><span>Minha parte</span><strong>{formatBRL(d.ownerCents)}</strong></li>
            <li><span>Terceiros</span><strong>{formatBRL(d.totalCents - d.ownerCents)}</strong></li>
            <li><span>Pago</span><strong>{formatBRL(d.paidCents)}</strong></li>
            <li><span>Falta pagar</span><strong>{formatBRL(d.payableCents)}</strong></li>
            <li><span>Limite disponível</span><strong>{formatBRL(d.limitAvailableCents)}</strong></li>
            {#if d.invoice.carriedBalanceCents !== 0}
              <li>
                <span>Saldo anterior</span><strong>{formatBRL(d.invoice.carriedBalanceCents)}</strong>
              </li>
            {/if}
          </ul>
          <p class="muted small">
            Fecha {formatDate(d.invoice.closingDate)} ({d.daysToClosing} dias) · vence {formatDate(
              d.invoice.dueDate,
            )} ({d.daysToDue} dias)
          </p>
        </article>

        <article class="panel">
          <h2>Por pessoa</h2>
          <ul class="plain">
            {#each d.byPerson as p (p.personId)}
              <li>
                <span>{p.personId === r.self.id ? 'Eu' : nameOf(r.people, p.personId)}</span>
                <span>
                  <strong>{formatBRL(p.amountCents)}</strong>
                  {#if p.personId !== r.self.id}
                    <button type="button" class="btn ghost sm" onclick={() => showBilling(p.personId)}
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
            <button type="button" class="btn" onclick={() => copy(b.text)}>Copiar resumo</button>
          {/if}
        </article>

        <article class="panel">
          <h2>Ajustar datas</h2>
          <form class="form" onsubmit={adjust}>
            <div class="row">
              <label class="field"
                ><span>Fechamento</span><input type="date" bind:value={closingDate} required /></label
              >
              <label class="field"
                ><span>Vencimento</span><input type="date" bind:value={dueDate} required /></label
              >
            </div>
            <button type="submit" class="btn">Salvar datas</button>
          </form>
        </article>

        <article class="panel">
          <h2>Registrar pagamento</h2>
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
              <button type="submit" class="btn primary">Pagar</button>
              {#if d.status === 'open'}
                <button type="button" class="btn" onclick={close}>Fechar fatura</button>
              {/if}
            </div>
          </form>
        </article>
      </div>

      <h2 class="section-title">Itens</h2>
      {#if d.items.length === 0}
        <p class="status empty">Fatura sem lançamentos.</p>
      {:else}
        <ul class="list">
          {#each d.items as it (it.id)}
            <li class="item">
              <div class="item-main">
                <strong>{it.description}</strong>
                <span class="muted small"
                  >{formatDate(it.date)} · {TYPE_LABEL[it.type]}
                  {#if it.installmentCount && it.installmentCount > 1}
                    · {it.installmentNumber}/{it.installmentCount}{/if}</span
                >
              </div>
              <div class="item-side">
                <strong>{formatBRL(it.type === 'expense' ? it.amountCents : -it.amountCents)}</strong>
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
    {/if}
  {/if}
</section>
