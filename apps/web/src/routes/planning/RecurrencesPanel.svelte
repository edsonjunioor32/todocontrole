<script lang="ts">
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Logo from '../../components/Logo.svelte';
  import Status from '../../components/Status.svelte';
  import type { Api } from '../../lib/api.ts';
  import { centsToInput, errorMessage, formatBRL, formatDate, today } from '../../lib/format.ts';
  import { nameOf, type Refs } from '../../lib/refs.ts';
  import type { Recurrence, RecurrenceInput, RecurrenceRule } from '../../lib/types.ts';

  interface Props {
    api: Api;
    refs: Refs;
    onchange?: () => void;
  }
  let { api, refs, onchange }: Props = $props();

  const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const MONTHS = [
    'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
  ];

  let loading = $state(true);
  let error = $state<string | null>(null);
  let items = $state<Recurrence[]>([]);
  let msg = $state<string | null>(null);

  let editing = $state<string | null>(null);
  let description = $state('');
  let type = $state<'expense' | 'income'>('expense');
  let freq = $state<RecurrenceRule['freq']>('monthly');
  let day = $state(5);
  let ruleMonth = $state(1);
  let amountText = $state('');
  let target = $state<'account' | 'card'>('account');
  let accountId = $state('');
  let cardId = $state('');
  let categoryId = $state('');
  let splitPerson = $state('');
  let splitPercent = $state(50);
  let startDate = $state(today());
  let endDate = $state('');
  let formError = $state<string | null>(null);
  let busy = $state(false);

  const others = $derived(refs.people.filter((p) => !p.isSelf));
  const cats = $derived(refs.categories.filter((c) => c.kind === type));

  async function load() {
    loading = true;
    error = null;
    try {
      items = await api.recurrences.list();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  function describeRule(r: RecurrenceRule): string {
    if (r.freq === 'weekly') return `toda ${WEEKDAYS[r.day] ?? r.day}`;
    if (r.freq === 'yearly') return `todo ano em ${r.day} de ${MONTHS[r.month - 1] ?? r.month}`;
    return `todo dia ${r.day}`;
  }

  function reset() {
    editing = null;
    description = '';
    type = 'expense';
    freq = 'monthly';
    day = 5;
    ruleMonth = 1;
    amountText = '';
    target = 'account';
    accountId = '';
    cardId = '';
    categoryId = '';
    splitPerson = '';
    splitPercent = 50;
    startDate = today();
    endDate = '';
    formError = null;
  }

  function edit(r: Recurrence) {
    editing = r.id;
    description = r.description;
    type = r.type;
    freq = r.rule.freq;
    day = r.rule.day;
    ruleMonth = r.rule.freq === 'yearly' ? r.rule.month : 1;
    amountText = centsToInput(r.estimatedCents);
    target = r.cardId ? 'card' : 'account';
    accountId = r.accountId ?? '';
    cardId = r.cardId ?? '';
    categoryId = r.categoryId ?? '';
    const share = r.splits.find((s) => s.personId !== refs.self.id);
    splitPerson = share?.personId ?? '';
    splitPercent = share?.percent ?? 50;
    startDate = r.startDate;
    endDate = r.endDate ?? '';
    formError = null;
  }

  function rule(): RecurrenceRule {
    if (freq === 'weekly') return { freq, day: Math.min(6, Math.max(0, day)) };
    if (freq === 'yearly') return { freq, day, month: ruleMonth };
    return { freq, day };
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const estimatedCents = parseMoney(amountText);
    if (!description.trim()) return void (formError = 'Informe a descrição.');
    if (!estimatedCents || estimatedCents <= 0) return void (formError = 'Informe o valor estimado.');
    const useCard = type === 'expense' && target === 'card';
    if (useCard ? !cardId : !accountId) return void (formError = 'Escolha a conta ou o cartão.');
    if (endDate && endDate < startDate) return void (formError = 'O fim deve ser depois do início.');
    const input: RecurrenceInput = {
      description: description.trim(),
      type,
      rule: rule(),
      estimatedCents,
      accountId: useCard ? null : accountId,
      cardId: useCard ? cardId : null,
      categoryId: categoryId || null,
      splits: splitPerson ? [{ personId: splitPerson, percent: splitPercent }] : [],
      startDate,
      endDate: endDate || null,
    };
    busy = true;
    formError = null;
    try {
      if (editing) await api.recurrences.update(editing, input);
      else await api.recurrences.create(input);
      reset();
      await load();
      onchange?.();
    } catch (err) {
      formError = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function remove(r: Recurrence) {
    if (!confirm(`Remover a recorrência ${r.description}? Lançamentos já gerados continuam.`)) return;
    try {
      await api.recurrences.remove(r.id);
      await load();
    } catch (err) {
      error = errorMessage(err);
    }
  }

  async function run() {
    try {
      await api.recurrences.run();
      msg = 'Pendentes gerados para os próximos 31 dias.';
      onchange?.();
    } catch (err) {
      error = errorMessage(err);
    }
  }
</script>

<article class="card section" aria-labelledby="rec-title">
  <div class="section-heading">
    <div><h2 id="rec-title">Recorrências</h2><p>Automatize lançamentos que se repetem.</p></div>
    <div class="actions"><button type="button" class="button small" onclick={run}>Gerar pendentes agora</button></div>
  </div>
  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  <Status {loading} {error} empty={items.length === 0} emptyText="Nenhuma recorrência cadastrada." onretry={load} />
  {#if !loading && !error && items.length > 0}
    <ul class="account-list">
      {#each items as r (r.id)}
        {@const origin = r.cardId ? nameOf(refs.cards, r.cardId) : nameOf(refs.accounts, r.accountId)}
        <li class="account-row">
          <Logo name={origin} size={38} />
          <div class="item-main">
            <strong>{r.description}</strong>
            <span class="muted small">
              {describeRule(r.rule)} · {origin} · {nameOf(refs.categories, r.categoryId)}
              {#if r.splits.length > 0}· dividido{/if}
              {#if r.endDate}· até {formatDate(r.endDate)}{/if}
            </span>
            <span class="actions wrap">
              <button type="button" class="button small" onclick={() => edit(r)}>Editar</button>
              <button type="button" class="button small danger" onclick={() => remove(r)}>Remover</button>
            </span>
          </div>
          <span class="item-side {r.type === 'expense' ? 'neg' : 'pos'}">
            {formatBRL(r.type === 'expense' ? -r.estimatedCents : r.estimatedCents)}
          </span>
        </li>
      {/each}
    </ul>
  {/if}

  <form class="form" onsubmit={save}>
    <h3>{editing ? 'Editar recorrência' : 'Nova recorrência'}</h3>
    <div class="row">
      <label class="field"><span>Descrição</span><input bind:value={description} maxlength="200" required /></label>
      <label class="field">
        <span>Tipo</span>
        <select bind:value={type}>
          <option value="expense">Despesa</option>
          <option value="income">Receita</option>
        </select>
      </label>
    </div>
    <div class="row">
      <label class="field">
        <span>Repetição</span>
        <select bind:value={freq}>
          <option value="monthly">Mensal</option>
          <option value="weekly">Semanal</option>
          <option value="yearly">Anual</option>
        </select>
      </label>
      {#if freq === 'weekly'}
        <label class="field">
          <span>Dia da semana</span>
          <select bind:value={day}>
            {#each WEEKDAYS as w, i (w)}<option value={i}>{w}</option>{/each}
          </select>
        </label>
      {:else}
        <label class="field">
          <span>Dia do mês</span>
          <input type="number" min="1" max="31" bind:value={day} required />
        </label>
        {#if freq === 'yearly'}
          <label class="field">
            <span>Mês</span>
            <select bind:value={ruleMonth}>
              {#each MONTHS as m, i (m)}<option value={i + 1}>{m}</option>{/each}
            </select>
          </label>
        {/if}
      {/if}
      <label class="field">
        <span>Valor estimado (R$)</span>
        <input inputmode="decimal" bind:value={amountText} required />
      </label>
    </div>
    <div class="row">
      {#if type === 'expense'}
        <label class="field">
          <span>Pagar com</span>
          <select bind:value={target}>
            <option value="account">Conta</option>
            <option value="card">Cartão</option>
          </select>
        </label>
      {/if}
      {#if type === 'expense' && target === 'card'}
        <label class="field">
          <span>Cartão</span>
          <select bind:value={cardId} required>
            <option value="">Escolha…</option>
            {#each refs.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
          </select>
        </label>
      {:else}
        <label class="field">
          <span>Conta</span>
          <select bind:value={accountId} required>
            <option value="">Escolha…</option>
            {#each refs.accounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
          </select>
        </label>
      {/if}
      <label class="field">
        <span>Categoria</span>
        <select bind:value={categoryId}>
          <option value="">Sem categoria</option>
          {#each cats as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      </label>
    </div>
    {#if type === 'expense' && others.length > 0}
      <div class="row">
        <label class="field">
          <span>Dividir com</span>
          <select bind:value={splitPerson}>
            <option value="">Ninguém (só eu)</option>
            {#each others as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
          </select>
        </label>
        {#if splitPerson}
          <label class="field">
            <span>Parte da pessoa (%)</span>
            <input type="number" min="1" max="100" bind:value={splitPercent} />
          </label>
        {/if}
      </div>
    {/if}
    <div class="row">
      <label class="field"><span>Início</span><input type="date" bind:value={startDate} required /></label>
      <label class="field"><span>Fim (opcional)</span><input type="date" bind:value={endDate} /></label>
    </div>
    {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
    <div class="actions wrap">
      <button type="submit" class="button primary" disabled={busy}>
        {editing ? 'Salvar recorrência' : 'Criar recorrência'}
      </button>
      {#if editing}<button type="button" class="button" onclick={reset}>Cancelar</button>{/if}
    </div>
  </form>
</article>
