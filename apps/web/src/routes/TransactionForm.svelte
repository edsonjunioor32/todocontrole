<script lang="ts">
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import ClosedInvoiceConfirmation from '../components/ClosedInvoiceConfirmation.svelte';
  import { updateTransactionWithConfirmation } from '../lib/transaction-edit.ts';
  import type { Api } from '../lib/api.ts';
  import {
    centsToInput,
    errorMessage,
    formatBRL,
    formatDate,
    formatMonth,
    newClientId,
    today,
  } from '../lib/format.ts';
  import type { Refs } from '../lib/refs.ts';
  import {
    buildShares,
    draftFromSplits,
    emptySplit,
    previewInstallments,
    previewSplits,
    type SplitDraft,
    type SplitMode,
  } from '../lib/splits.ts';
  import type { Transaction, TransactionType } from '../lib/types.ts';

  interface Props {
    api: { transactions: Pick<Api['transactions'], 'create' | 'update'> };
    refs: Refs;
    editing?: Transaction | null;
    onsaved: () => void;
    oncancel?: () => void;
  }
  let { api, refs, editing = null, onsaved, oncancel }: Props = $props();

  // valores iniciais do formulário: capturados uma vez, de propósito
  const init = untrack(() => {
    const e = editing;
    const r = refs;
    const where = e
      ? e.cardId
        ? `card:${e.cardId}`
        : `acc:${e.accountId ?? ''}`
      : r.cards[0]
        ? `card:${r.cards[0].id}`
        : r.accounts[0]
          ? `acc:${r.accounts[0].id}`
          : '';
    return {
      isEdit: e !== null,
      type: e?.type ?? ('expense' as TransactionType),
      description: e?.description ?? '',
      amountText: e ? centsToInput(e.amountCents) : '',
      date: e?.date ?? today(),
      where,
      categoryId: e?.categoryId ?? '',
      status: e?.status ?? ('paid' as 'paid' | 'pending'),
      note: e?.note ?? '',
      split: e ? draftFromSplits(e.splits, r.self.id, centsToInput) : emptySplit(),
    };
  });
  const isEdit = init.isEdit;

  let type = $state<TransactionType>(init.type);
  let description = $state(init.description);
  let amountText = $state(init.amountText);
  let date = $state(init.date);
  let where = $state(init.where);
  let categoryId = $state(init.categoryId);
  let status = $state<'paid' | 'pending'>(init.status);
  let installments = $state(1);
  let note = $state(init.note);
  let split = $state<SplitDraft>(init.split);
  let closedAsk = $state<((confirmed: boolean) => void) | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const others = $derived(refs.people.filter((p) => !p.isSelf));
  const amountCents = $derived(parseMoney(amountText));
  const card = $derived(
    where.startsWith('card:') ? refs.cards.find((c) => `card:${c.id}` === where) : undefined,
  );
  const canInstall = $derived(!isEdit && card !== undefined && type === 'expense');
  const kind = $derived(type === 'income' ? 'income' : 'expense');
  const categories = $derived(
    refs.categories
      .filter((c) => c.kind === kind)
      .map((c) => ({
        id: c.id,
        label: c.parentId
          ? `${refs.categories.find((p) => p.id === c.parentId)?.name ?? ''} › ${c.name}`
          : c.name,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
  );
  const splitPreview = $derived(previewSplits(amountCents, refs.self.id, split));
  const plan = $derived(
    canInstall && installments > 1 ? previewInstallments(amountCents, installments, date, card) : [],
  );
  const personName = (id: string) =>
    id === refs.self.id ? 'Eu' : (refs.people.find((p) => p.id === id)?.name ?? '?');

  const MODES: { value: SplitMode; label: string }[] = [
    { value: 'self', label: 'Eu 100%' },
    { value: 'person', label: 'Pessoa 100%' },
    { value: 'half', label: 'Metade com…' },
    { value: 'percent', label: 'Percentual' },
    { value: 'custom', label: 'Valores livres' },
  ];

  function askClosedInvoice(): Promise<boolean> {
    return new Promise((resolve) => {
      closedAsk = (confirmed) => {
        closedAsk = null;
        resolve(confirmed);
      };
    });
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = null;
    if (!description.trim()) return void (error = 'Informe a descrição');
    if (amountCents === null || amountCents <= 0) return void (error = 'Valor inválido');
    if (!date) return void (error = 'Informe a data');
    if (!where) return void (error = 'Escolha a conta ou o cartão');
    const shares = buildShares(split);
    if (!shares.ok) return void (error = shares.error);
    if (!splitPreview.ok) return void (error = splitPreview.error);
    busy = true;
    try {
      if (editing) {
        const saved = await updateTransactionWithConfirmation(
          api.transactions,
          editing.id,
          {
            description: description.trim(),
            amountCents,
            date,
            categoryId: categoryId || null,
            status,
            note: note.trim() || null,
            splits: shares.shares,
          },
          askClosedInvoice,
        );
        if (!saved) return;
      } else {
        const [kindKey, id] = where.split(':');
        await api.transactions.create({
          clientId: newClientId(),
          type,
          description: description.trim(),
          amountCents,
          date,
          accountId: kindKey === 'acc' ? id : null,
          cardId: kindKey === 'card' ? id : null,
          categoryId: categoryId || null,
          status,
          installments: canInstall ? installments : 1,
          splits: shares.shares,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }
      onsaved();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<form class="form-grid" onsubmit={submit} novalidate aria-label="Lançamento">
  <label class="field">
    <span>Tipo de Operação</span>
    <select name="type" bind:value={type} disabled={isEdit}>
      <option value="expense">Despesa</option>
      <option value="income">Receita / Entrada</option>
      <option value="refund">Estorno</option>
    </select>
  </label>

  <label class="field">
    <span>Valor (R$)</span>
      <input
        name="amount"
        inputmode="decimal"
        placeholder="0,00"
        bind:value={amountText}
        aria-invalid={amountText && amountCents === null ? 'true' : undefined}
        required
      />
  </label>

  <label class="field wide">
    <span>Descrição do Lançamento</span>
    <input aria-label="Descrição" name="description" bind:value={description} maxlength="200" placeholder="Ex.: Supermercado, aluguel ou salário" required />
  </label>

  <label class="field">
    <span>Data do lançamento</span>
    <input type="date" name="date" bind:value={date} required />
  </label>

  <label class="field">
    <span>Banco / Conta ou Cartão</span>
    <select name="where" bind:value={where} disabled={isEdit} required>
      {#if refs.cards.length}
        <optgroup label="Cartões">
          {#each refs.cards.filter((c) => !c.archived) as c (c.id)}
            <option value={`card:${c.id}`}>{c.name}</option>
          {/each}
        </optgroup>
      {/if}
      {#if refs.accounts.length}
        <optgroup label="Contas">
          {#each refs.accounts.filter((a) => !a.archived) as a (a.id)}
            <option value={`acc:${a.id}`}>{a.name}</option>
          {/each}
        </optgroup>
      {/if}
    </select>
  </label>

  <label class="field">
    <span>Categoria</span>
      <select name="category" bind:value={categoryId}>
        <option value="">Sem categoria</option>
        {#each categories as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
      </select>
  </label>

  <label class="field">
    <span>Status</span>
      <select name="status" bind:value={status}>
        <option value="paid">Pago</option>
        <option value="pending">Pendente</option>
      </select>
  </label>

  {#if canInstall}
    <label class="field">
      <span>Parcelas da compra</span>
      <input aria-label="Parcelas" type="number" name="installments" min="1" max="120" bind:value={installments} />
      <small>As parcelas serão distribuídas pelos meses da fatura.</small>
    </label>
    {#if plan.length > 1}
      <div class="preview wide" aria-live="polite">
        <h3>Parcelas</h3>
        <ul class="plain" data-testid="installments-preview">
          {#each plan as p (p.number)}
            <li>
              <span>{p.number}/{p.count} · {formatDate(p.date)}</span>
              {#if p.invoice}<span class="muted">fatura {formatMonth(p.invoice.referenceMonth)}</span
                >{/if}
              <strong>{formatBRL(p.amountCents)}</strong>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}

  <fieldset class="field wide">
    <legend>Divisão com terceiros</legend>
    <select name="splitMode" bind:value={split.mode} aria-label="Modo de divisão">
      {#each MODES as m (m.value)}<option value={m.value}>{m.label}</option>{/each}
    </select>
    {#if split.mode === 'person' || split.mode === 'half' || split.mode === 'percent'}
      <label class="field">
        <span>Pessoa</span>
        <select name="splitPerson" bind:value={split.personId}>
          <option value="">Escolha…</option>
          {#each others as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
        </select>
      </label>
    {/if}
    {#if split.mode === 'percent'}
      <label class="field">
        <span>Percentual da pessoa (%)</span>
        <input name="splitPercent" inputmode="decimal" placeholder="50" bind:value={split.percent} />
      </label>
    {/if}
    {#if split.mode === 'custom'}
      {#each others as p (p.id)}
        <label class="field">
          <span>Valor de {p.name} (R$)</span>
          <input
            inputmode="decimal"
            placeholder="0,00"
            value={split.custom[p.id] ?? ''}
            oninput={(e) => (split.custom[p.id] = e.currentTarget.value)}
          />
        </label>
      {/each}
      <p class="muted small">O que sobrar fica com você.</p>
    {/if}
    <div class="preview" aria-live="polite" data-testid="split-preview">
      {#if splitPreview.ok}
        <ul class="plain">
          {#each splitPreview.splits as s (s.personId)}
            <li><span>{personName(s.personId)}</span><strong>{formatBRL(s.amountCents)}</strong></li>
          {/each}
        </ul>
      {:else}
        <p class="muted small">{splitPreview.error}</p>
      {/if}
    </div>
  </fieldset>

  <label class="field wide">
    <span>Observação</span>
    <textarea name="note" rows="3" maxlength="1000" placeholder="Anote algo importante" bind:value={note}></textarea>
  </label>

  {#if error}<p class="error-text wide" role="alert">{error}</p>{/if}
  <div class="actions wide">
    {#if oncancel}<button type="button" class="button ghost" onclick={oncancel}>Cancelar</button>{/if}
    <button type="submit" class="button primary" disabled={busy}>
      {busy ? 'Salvando…' : isEdit ? 'Salvar alterações' : 'Lançar'}
    </button>
  </div>
</form>

{#if closedAsk}
  <ClosedInvoiceConfirmation onanswer={closedAsk} />
{/if}
