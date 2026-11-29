<script lang="ts">
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Status from '../../components/Status.svelte';
  import type { Api } from '../../lib/api.ts';
  import { centsToInput, currentMonth, errorMessage, formatBRL, formatMonth } from '../../lib/format.ts';
  import type { Refs } from '../../lib/refs.ts';
  import type { BudgetLevel, BudgetStatusRow } from '../../lib/types.ts';

  interface Props {
    api: Api;
    refs: Refs;
    month?: string;
  }
  let { api, refs, month = currentMonth() }: Props = $props();

  const LEVEL_LABEL: Record<BudgetLevel, string> = {
    ok: 'Dentro do orçamento',
    warning: 'Atenção',
    exceeded: 'Estourado',
  };

  let loading = $state(true);
  let error = $state<string | null>(null);
  let rows = $state<BudgetStatusRow[]>([]);
  let editing = $state<string | null>(null);
  let categoryId = $state('');
  let limitText = $state('');
  let formError = $state<string | null>(null);
  let busy = $state(false);

  const expenseCats = $derived(refs.categories.filter((c) => c.kind === 'expense'));
  const free = $derived(
    expenseCats.filter((c) => editing || !rows.some((r) => r.categoryId === c.id)),
  );

  async function load() {
    loading = true;
    error = null;
    try {
      rows = await api.budgets.status(month);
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

  function reset() {
    editing = null;
    categoryId = '';
    limitText = '';
    formError = null;
  }

  function edit(r: BudgetStatusRow) {
    editing = r.budgetId;
    categoryId = r.categoryId;
    limitText = centsToInput(r.limitCents);
    formError = null;
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const limitCents = parseMoney(limitText);
    if (!categoryId) return void (formError = 'Escolha a categoria.');
    if (!limitCents || limitCents <= 0) return void (formError = 'Informe um limite positivo.');
    busy = true;
    formError = null;
    try {
      if (editing) await api.budgets.update(editing, { limitCents });
      else await api.budgets.create({ categoryId, month, limitCents });
      reset();
      await load();
    } catch (err) {
      formError = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function remove(r: BudgetStatusRow) {
    if (!confirm(`Remover o orçamento de ${r.categoryName}?`)) return;
    try {
      await api.budgets.remove(r.budgetId);
      await load();
    } catch (err) {
      error = errorMessage(err);
    }
  }
</script>

<article class="card section" aria-labelledby="budgets-title">
  <div class="section-heading">
    <div><h2 id="budgets-title">Orçamentos de {formatMonth(month)}</h2><p>Defina limites e acompanhe o ritmo das categorias.</p></div>
  </div>
  <Status
    {loading}
    {error}
    empty={rows.length === 0}
    emptyText="Nenhum orçamento para este mês."
    onretry={load}
  />
  {#if !loading && !error && rows.length > 0}
    <ul class="budget-list" aria-label="Status dos orçamentos">
      {#each rows as r (r.budgetId)}
        <li class="budget-row stack budget {r.level}">
          <div class="spread">
            <strong>{r.categoryName}</strong>
            <span class="badge level-{r.level}">{LEVEL_LABEL[r.level]}</span>
          </div>
          <div
            class="meter"
            role="meter"
            aria-label="Uso do orçamento de {r.categoryName}"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(r.percent)}
            aria-valuetext="{Math.round(r.percent)}% — {LEVEL_LABEL[r.level]}"
          >
            <span class="meter-fill {r.level}" style:width="{Math.min(100, r.percent)}%"></span>
          </div>
          <div class="spread small">
            <span>Gasto {formatBRL(r.spentCents)} de {formatBRL(r.limitCents)}</span>
            <span class={r.remainingCents < 0 ? 'neg' : ''}>
              {r.remainingCents < 0 ? 'Excedeu' : 'Resta'}
              {formatBRL(Math.abs(r.remainingCents))}
            </span>
          </div>
          <div class="actions wrap">
            <button type="button" class="button small" onclick={() => edit(r)}>Editar</button>
            <button type="button" class="button small danger" onclick={() => remove(r)}>Remover</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  <form class="form" onsubmit={save} aria-label={editing ? 'Editar orçamento' : 'Novo orçamento'}>
    <h3>{editing ? 'Editar orçamento' : 'Novo orçamento'}</h3>
    <div class="row">
      <label class="field">
        <span>Categoria</span>
        <select bind:value={categoryId} disabled={Boolean(editing)} required>
          <option value="">Escolha…</option>
          {#each free as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Limite (R$)</span>
        <input inputmode="decimal" bind:value={limitText} placeholder="0,00" required />
      </label>
    </div>
    {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
    <div class="actions wrap">
      <button type="submit" class="button primary" disabled={busy}>
        {editing ? 'Salvar orçamento' : 'Criar orçamento'}
      </button>
      {#if editing}<button type="button" class="button" onclick={reset}>Cancelar</button>{/if}
    </div>
  </form>
</article>
