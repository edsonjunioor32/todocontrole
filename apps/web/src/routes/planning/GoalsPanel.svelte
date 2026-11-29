<script lang="ts">
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Status from '../../components/Status.svelte';
  import type { Api } from '../../lib/api.ts';
  import { centsToInput, errorMessage, formatBRL, formatDate } from '../../lib/format.ts';
  import type { Refs } from '../../lib/refs.ts';
  import type { Goal } from '../../lib/types.ts';

  interface Props {
    api: Api;
    refs: Refs;
  }
  let { api, refs }: Props = $props();

  let loading = $state(true);
  let error = $state<string | null>(null);
  let goals = $state<Goal[]>([]);
  let msg = $state<string | null>(null);

  let editing = $state<string | null>(null);
  let name = $state('');
  let targetText = $state('');
  let deadline = $state('');
  let accountId = $state('');
  let formError = $state<string | null>(null);
  let busy = $state(false);

  let moveFor = $state<string | null>(null);
  let moveKind = $state<'in' | 'out'>('in');
  let moveText = $state('');
  let moveError = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      goals = await api.goals.list();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  function reset() {
    editing = null;
    name = '';
    targetText = '';
    deadline = '';
    accountId = '';
    formError = null;
  }

  function edit(g: Goal) {
    editing = g.id;
    name = g.name;
    targetText = centsToInput(g.targetCents);
    deadline = g.deadline ?? '';
    accountId = g.accountId ?? '';
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const targetCents = parseMoney(targetText);
    if (!name.trim()) return void (formError = 'Informe o nome da meta.');
    if (!targetCents || targetCents <= 0) return void (formError = 'Informe um valor-alvo positivo.');
    busy = true;
    formError = null;
    const input = {
      name: name.trim(),
      targetCents,
      deadline: deadline || null,
      accountId: accountId || null,
    };
    try {
      if (editing) await api.goals.update(editing, input);
      else await api.goals.create(input);
      reset();
      await load();
    } catch (err) {
      formError = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function remove(g: Goal) {
    if (!confirm(`Remover a meta ${g.name}?`)) return;
    try {
      await api.goals.remove(g.id);
      await load();
    } catch (err) {
      error = errorMessage(err);
    }
  }

  function startMove(g: Goal, kind: 'in' | 'out') {
    moveFor = g.id;
    moveKind = kind;
    moveText = '';
    moveError = null;
  }

  async function move(e: SubmitEvent, g: Goal) {
    e.preventDefault();
    const cents = parseMoney(moveText);
    if (!cents || cents <= 0) return void (moveError = 'Informe um valor positivo.');
    if (moveKind === 'out' && cents > g.currentCents)
      return void (moveError = 'O resgate não pode passar do valor guardado.');
    try {
      await api.goals.contribute(g.id, { amountCents: moveKind === 'in' ? cents : -cents });
      msg = moveKind === 'in' ? 'Aporte registrado.' : 'Resgate registrado.';
      moveFor = null;
      await load();
    } catch (err) {
      moveError = errorMessage(err);
    }
  }
</script>

<article class="card section" aria-labelledby="goals-title">
  <div class="section-heading">
    <div><h2 id="goals-title">Metas e sonhos</h2><p>Transforme objetivos em progresso visível.</p></div>
  </div>
  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  <Status {loading} {error} empty={goals.length === 0} emptyText="Nenhuma meta criada." onretry={load} />
  {#if !loading && !error && goals.length > 0}
    <ul class="goal-list">
      {#each goals as g (g.id)}
        <li class="goal-row stack">
          <div class="spread">
            <strong>{g.name}</strong>
            <span>{formatBRL(g.currentCents)} de {formatBRL(g.targetCents)}</span>
          </div>
          <div
            class="meter"
            role="progressbar"
            aria-label="Progresso da meta {g.name}"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.round(g.progressPercent))}
          >
            <span class="meter-fill ok" style:width="{Math.min(100, g.progressPercent)}%"></span>
          </div>
          <span class="muted small">
            {Math.round(g.progressPercent)}%
            {#if g.deadline}· prazo {formatDate(g.deadline)}{/if}
          </span>
          {#if moveFor === g.id}
            <form class="inline-form" onsubmit={(e) => move(e, g)}>
              <label class="field">
                <span>{moveKind === 'in' ? 'Valor do aporte' : 'Valor do resgate'} (R$)</span>
                <input inputmode="decimal" bind:value={moveText} required />
              </label>
              <button type="submit" class="button primary small">Confirmar</button>
              <button type="button" class="button small" onclick={() => (moveFor = null)}>Cancelar</button>
              {#if moveError}<p class="error-text" role="alert">{moveError}</p>{/if}
            </form>
          {:else}
            <div class="actions wrap">
              <button type="button" class="button small" onclick={() => startMove(g, 'in')}>Aportar</button>
              <button
                type="button"
                class="button small"
                onclick={() => startMove(g, 'out')}
                disabled={g.currentCents <= 0}>Resgatar</button
              >
              <button type="button" class="button small" onclick={() => edit(g)}>Editar</button>
              <button type="button" class="button small danger" onclick={() => remove(g)}>Remover</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form class="form" onsubmit={save}>
    <h3>{editing ? 'Editar meta' : 'Nova meta'}</h3>
    <div class="row">
      <label class="field"><span>Nome</span><input bind:value={name} maxlength="80" required /></label>
      <label class="field">
        <span>Valor-alvo (R$)</span>
        <input inputmode="decimal" bind:value={targetText} required />
      </label>
    </div>
    <div class="row">
      <label class="field"><span>Prazo (opcional)</span><input type="date" bind:value={deadline} /></label>
      <label class="field">
        <span>Conta vinculada (opcional)</span>
        <select bind:value={accountId}>
          <option value="">Nenhuma</option>
          {#each refs.accounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
        </select>
      </label>
    </div>
    {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
    <div class="actions wrap">
      <button type="submit" class="button primary" disabled={busy}>{editing ? 'Salvar meta' : 'Criar meta'}</button>
      {#if editing}<button type="button" class="button" onclick={reset}>Cancelar</button>{/if}
    </div>
  </form>
</article>
