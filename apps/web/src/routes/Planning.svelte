<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { currentMonth, errorMessage } from '../lib/format.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import BudgetsPanel from './planning/BudgetsPanel.svelte';
  import GoalsPanel from './planning/GoalsPanel.svelte';
  import PendingPanel from './planning/PendingPanel.svelte';
  import RecurrencesPanel from './planning/RecurrencesPanel.svelte';

  type Tab = 'budgets' | 'goals' | 'recurrences' | 'pending';
  const TABS: { id: Tab; label: string }[] = [
    { id: 'budgets', label: 'Orçamentos' },
    { id: 'goals', label: 'Metas' },
    { id: 'recurrences', label: 'Recorrências' },
    { id: 'pending', label: 'Pendentes' },
  ];

  let tab = $state<Tab>('budgets');
  let refs = $state<Refs | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let month = $state(currentMonth());
  let version = $state(0);

  async function load() {
    loading = true;
    error = null;
    try {
      refs = await loadRefs(api);
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  function keyNav(e: KeyboardEvent, i: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = (i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    tab = TABS[next]!.id;
    document.getElementById(`plan-tab-${tab}`)?.focus();
  }
</script>

<section class="page" aria-labelledby="plan-title">
  <Topbar id="plan-title" title="Planejamento" subtitle="Defina metas e orçamentos para manter a disciplina financeira">{#if tab === 'budgets'}
      <input class="month-select" type="month" aria-label="Mês de referência" bind:value={month} />
    {/if}</Topbar>
  <div class="content">

  <div class="card section planning-tabs" role="tablist" aria-label="Seções do planejamento">
    <div class="section-heading">
      <div>
        <h2>Organize o próximo passo</h2>
        <p>Escolha uma visão para acompanhar seus compromissos financeiros.</p>
      </div>
    </div>
    <div class="tabs">
    {#each TABS as t, i (t.id)}
      <button
        type="button"
        role="tab"
        class="tab"
        id="plan-tab-{t.id}"
        aria-selected={tab === t.id}
        aria-controls="plan-panel"
        tabindex={tab === t.id ? 0 : -1}
        onclick={() => (tab = t.id)}
        onkeydown={(e) => keyNav(e, i)}>{t.label}</button
      >
    {/each}
    </div>
  </div>

  <Status {loading} {error} onretry={load} />

  {#if refs}
    <div class="grid auto-grid" role="tabpanel" id="plan-panel" aria-labelledby="plan-tab-{tab}">
      {#if tab === 'budgets'}
        {#key month}<BudgetsPanel {api} {refs} {month} />{/key}
      {:else if tab === 'goals'}
        <GoalsPanel {api} {refs} />
      {:else if tab === 'recurrences'}
        <RecurrencesPanel {api} {refs} onchange={() => version++} />
      {:else}
        <PendingPanel {api} {refs} {version} />
      {/if}
    </div>
  {/if}
  </div>
</section>
