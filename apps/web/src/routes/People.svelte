<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import {
    centsToInput,
    errorMessage,
    formatBRL,
    formatDate,
    formatMonth,
    RECEIVABLE_STATUS_LABEL,
    today,
  } from '../lib/format.ts';
  import { createPaymentSubmitter } from '../lib/payment-attempts.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import { owedByPerson } from '../lib/summary.ts';
  import type { InvoiceSummary, Receivable, Transaction } from '../lib/types.ts';

  let refs = $state<Refs | null>(null);
  let receivables = $state<Receivable[]>([]);
  let txs = $state<Transaction[]>([]);
  let invoices = $state<InvoiceSummary[]>([]);
  let personId = $state('');
  let loading = $state(true);
  let error = $state<string | null>(null);
  let msg = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let paying = $state<Receivable | null>(null);
  let paymentPending = $state(false);
  let payAmount = $state('');
  let payDate = $state(today());
  let payAccount = $state('');
  let billingText = $state('');
  let creating = $state(false);
  let newPersonName = $state('');
  let newPersonPix = $state('');
  const submitReceipt = createPaymentSubmitter(api.receivables.pay);

  async function load() {
    loading = true;
    error = null;
    try {
      const [r, rc, t, i] = await Promise.all([
        loadRefs(api),
        api.receivables.list(),
        api.transactions.list(),
        api.invoices.list(),
      ]);
      refs = r;
      receivables = rc;
      txs = t;
      invoices = i;
      if (!personId) personId = r.people.find((p) => !p.isSelf)?.id ?? '';
      if (!payAccount) payAccount = r.accounts[0]?.id ?? '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  const others = $derived(refs?.people.filter((p) => !p.isSelf) ?? []);
  const owed = $derived(owedByPerson(receivables));
  const mine = $derived(receivables.filter((r) => r.personId === personId));
  const totalDue = $derived(mine.reduce((sum, r) => sum + r.amountCents, 0));
  const totalReceived = $derived(mine.reduce((sum, r) => sum + r.receivedCents, 0));
  const statement = $derived(
    txs
      .flatMap((t) =>
        t.splits
          .filter((s) => s.personId === personId && s.amountCents !== 0)
          .map((s) => ({ id: s.id, date: t.date, description: t.description, cents: s.amountCents })),
      )
      .sort((a, b) => (a.date < b.date ? 1 : -1)),
  );
  const invoiceLabel = (id: string | null) => {
    const inv = invoices.find((i) => i.invoice.id === id);
    if (!inv || !refs) return 'Sem fatura';
    const card = refs.cards.find((c) => c.id === inv.invoice.cardId)?.name ?? '';
    return `${card} ${formatMonth(inv.invoice.referenceMonth)}`;
  };

  function startPay(r: Receivable) {
    if (paymentPending || r.personId !== personId) return;
    paying = r;
    payAmount = centsToInput(r.amountCents - r.receivedCents);
    actionError = null;
  }

  async function submitPay(e: SubmitEvent) {
    e.preventDefault();
    if (!paying || paymentPending || paying.personId !== personId) return;
    const cents = parseMoney(payAmount);
    if (cents === null || cents <= 0) return void (actionError = 'Valor inválido');
    paymentPending = true;
    actionError = null;
    msg = null;
    try {
      await submitReceipt(paying.id, {
        amountCents: cents,
        date: payDate,
        ...(payAccount ? { accountId: payAccount } : {}),
      });
      paying = null;
      msg = 'Recebimento registrado.';
      await load();
    } catch (err) {
      actionError = errorMessage(err);
    } finally {
      paymentPending = false;
    }
  }

  async function billing(r: Receivable) {
    actionError = null;
    if (!r.invoiceId) return;
    try {
      billingText = (await api.invoices.billing(r.invoiceId, r.personId)).text;
    } catch (err) {
      actionError = errorMessage(err);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(billingText);
      msg = 'Resumo copiado.';
    } catch {
      actionError = 'Não foi possível copiar; selecione o texto manualmente.';
    }
  }

  function startCreate() {
    newPersonName = '';
    newPersonPix = '';
    actionError = null;
    creating = true;
  }

  async function submitPerson(e: SubmitEvent) {
    e.preventDefault();
    const name = newPersonName.trim();
    if (!name) return void (actionError = 'Informe o nome da pessoa.');
    try {
      const person = await api.people.create({
        name,
        pixKey: newPersonPix.trim() || null,
        defaultCardId: null,
      });
      personId = person.id;
      creating = false;
      msg = 'Pessoa adicionada.';
      await load();
    } catch (err) {
      actionError = errorMessage(err);
    }
  }
</script>

<section class="page" aria-labelledby="people-title">
  <Topbar id="people-title" title="Pessoas e Recebíveis" subtitle="Quem deve o quê e os acertos pendentes">
    <button type="button" class="button primary" onclick={startCreate}>
      <Icon name="plus" size={16} />
      <span>Nova pessoa</span>
    </button>
  </Topbar>
  <div class="content">

  <Status
    {loading}
    {error}
    empty={!!refs && others.length === 0}
    emptyText="Cadastre pessoas em Cadastros para dividir gastos."
    onretry={load}
  />

  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  {#if actionError && !paying && !billingText && !creating}<p class="error-text" role="alert">{actionError}</p>{/if}

  {#if !loading && !error && refs && others.length > 0}
    <div class="chips" role="group" aria-label="Pessoa">
      {#each others as p (p.id)}
        <button
          type="button"
          class="chip"
          aria-pressed={p.id === personId}
          disabled={paymentPending}
          onclick={() => {
            if (paymentPending || personId === p.id) return;
            personId = p.id;
            paying = null;
            actionError = null;
            billingText = '';
          }}
        >
          {p.name} · {formatBRL(owed.get(p.id) ?? 0)}
        </button>
      {/each}
    </div>

    {#if actionError && !creating}<p class="error-text" role="alert">{actionError}</p>{/if}

    <div class="grid summary-grid three-column">
      <article class="card summary-card net-balance">
        <span class="label">Pessoa selecionada</span>
        <div class="value accent">{others.find((p) => p.id === personId)?.name ?? '—'}</div>
        <div class="helper">acompanhamento individual</div>
      </article>
      <article class="card summary-card expense">
        <span class="label">Total a receber</span>
        <div class="value negative">{formatBRL(totalDue)}</div>
        <div class="helper">faturas e divisões registradas</div>
      </article>
      <article class="card summary-card income">
        <span class="label">Total recebido</span>
        <div class="value positive">{formatBRL(totalReceived)}</div>
        <div class="helper">valores já conciliados</div>
      </article>
    </div>

    <div class="grid two-column">
      <article class="card section">
        <div class="section-heading">
          <div><h2>Recebíveis</h2><p>Valores pendentes de acerto</p></div>
        </div>
        {#if mine.length === 0}
          <p class="muted">Nenhum recebível. Eles são gerados ao fechar uma fatura.</p>
        {:else}
          <ul class="plain">
            {#each mine as r (r.id)}
              <li class="stack">
                <div class="spread">
                  <strong>{invoiceLabel(r.invoiceId)}</strong>
                  <span class="badge {r.status}">{RECEIVABLE_STATUS_LABEL[r.status]}</span>
                </div>
                <div class="spread small">
                  <span>Devido {formatBRL(r.amountCents)}</span>
                  <span>Recebido {formatBRL(r.receivedCents)}</span>
                </div>
                <div class="actions wrap">
                  {#if r.status !== 'received'}
                    <button type="button" class="button small" disabled={paymentPending} onclick={() => startPay(r)}
                      >Registrar recebimento</button
                    >
                  {/if}
                  {#if r.invoiceId}
                    <button type="button" class="button ghost small" onclick={() => billing(r)}
                      >Resumo de cobrança</button
                    >
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}

        {#if paying}
          <form class="form" onsubmit={submitPay} aria-label="Registrar recebimento">
            <label class="field"
              ><span>Valor (R$)</span><input inputmode="decimal" bind:value={payAmount} required /></label
            >
            <div class="row">
              <label class="field"
                ><span>Data</span><input type="date" bind:value={payDate} required /></label
              >
              <label class="field">
                <span>Conta de destino</span>
                <select bind:value={payAccount}>
                  <option value="">Nenhuma</option>
                  {#each refs.accounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
                </select>
              </label>
            </div>
            <div class="actions">
              <button type="button" class="button ghost" disabled={paymentPending} onclick={() => (paying = null)}>Cancelar</button>
              <button type="submit" class="button primary" disabled={paymentPending}>Confirmar</button>
            </div>
          </form>
        {/if}

        {#if billingText}
          <label class="field">
            <span>Resumo de cobrança</span>
            <textarea readonly rows="6" value={billingText}></textarea>
          </label>
          <button type="button" class="button" onclick={copy}>Copiar resumo</button>
        {/if}
      </article>

      <article class="card section">
        <div class="section-heading">
          <div><h2>Extrato</h2><p>Movimentos atribuídos a esta pessoa</p></div>
        </div>
        {#if statement.length === 0}
          <p class="muted">Sem lançamentos divididos com esta pessoa.</p>
        {:else}
          <ul class="plain">
            {#each statement as s (s.id)}
              <li>
                <span>{formatDate(s.date)} · {s.description}</span><strong>{formatBRL(s.cents)}</strong>
              </li>
            {/each}
          </ul>
        {/if}
      </article>
    </div>
  {/if}
  </div>
</section>

{#if creating}
  <Modal title="Nova pessoa" subtitle="Cadastre alguém para dividir despesas e acompanhar recebíveis" onclose={() => (creating = false)}>
    <form class="form" onsubmit={submitPerson}>
      <label class="field">
        <span>Nome</span>
        <input bind:value={newPersonName} maxlength="80" autocomplete="name" placeholder="Ex.: Maria" required />
      </label>
      <label class="field">
        <span>Chave Pix <small>(opcional)</small></span>
        <input bind:value={newPersonPix} maxlength="140" placeholder="CPF, e-mail ou telefone" />
      </label>
      {#if actionError}<p class="error-text" role="alert">{actionError}</p>{/if}
      <div class="actions">
        <button type="button" class="button ghost" onclick={() => (creating = false)}>Cancelar</button>
        <button type="submit" class="button primary"><Icon name="plus" size={16} /> Salvar pessoa</button>
      </div>
    </form>
  </Modal>
{/if}
