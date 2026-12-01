<script lang="ts">
  import { untrack } from 'svelte';
  import Donut from '../components/Donut.svelte';
  import Icon from '../components/Icon.svelte';
  import Status from '../components/Status.svelte';
  import Topbar from '../components/Topbar.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { currentMonth, errorMessage, formatBRL } from '../lib/format.ts';
  import { endOfMonth, shiftMonth } from '../lib/periods.ts';
  import type { ReportGroup, ReportGroupBy, ReportSummary } from '../lib/types.ts';

  type ChartTab = 'category' | 'account' | 'card' | 'income';

  const TABS: { id: ChartTab; label: string; groupBy: ReportGroupBy }[] = [
    { id: 'category', label: 'Despesas por categoria', groupBy: 'category' },
    { id: 'account', label: 'Despesas por conta', groupBy: 'account' },
    { id: 'card', label: 'Despesas por cartão', groupBy: 'card' },
    { id: 'income', label: 'Receitas por categoria', groupBy: 'category' },
  ];

  const COLORS = [
    '#9b3de1',
    '#ef4444',
    '#079bd0',
    '#73b919',
    '#f59e0b',
    '#f97316',
    '#ec6d9d',
    '#9bb1bd',
    '#64748b',
  ];
  const MONTHS = [
    'janeiro',
    'fevereiro',
    'março',
    'abril',
    'maio',
    'junho',
    'julho',
    'agosto',
    'setembro',
    'outubro',
    'novembro',
    'dezembro',
  ];

  let month = $state(currentMonth());
  let tab = $state<ChartTab>('category');
  let data = $state<ReportSummary | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);

  const active = $derived(TABS.find((item) => item.id === tab) ?? TABS[0]!);
  const monthLabel = $derived.by(() => {
    const [year, monthNumber] = month.split('-').map(Number);
    return `${MONTHS[(monthNumber ?? 1) - 1] ?? month} de ${year}`;
  });
  const displayGroups = $derived.by(() => {
    const income = tab === 'income';
    return [...(data?.groups ?? [])]
      .filter((group) => (income ? group.incomeCents : group.netExpenseCents) > 0)
      .sort((a, b) => {
        const aValue = income ? a.incomeCents : a.netExpenseCents;
        const bValue = income ? b.incomeCents : b.netExpenseCents;
        return bValue - aValue;
      });
  });
  const chartGroups = $derived.by(() => {
    const visible = displayGroups.slice(0, 8);
    const rest = displayGroups.slice(8).reduce(
      (total, group) => total + (tab === 'income' ? group.incomeCents : group.netExpenseCents),
      0,
    );
    if (rest <= 0) return visible;
    return [
      ...visible,
      { key: '__other__', label: 'Outros', incomeCents: rest, netExpenseCents: rest } as ReportGroup,
    ];
  });
  const total = $derived(tab === 'income' ? (data?.totals.incomeCents ?? 0) : (data?.totals.netExpenseCents ?? 0));
  const valueOf = (group: ReportGroup) => (tab === 'income' ? group.incomeCents : group.netExpenseCents);
  const percentageOf = (value: number) => (total > 0 ? (value / total) * 100 : 0);
  const firstGroup = $derived(displayGroups[0]);
  const firstGroupLabel = $derived(firstGroup ? groupLabel(firstGroup) : '—');
  const firstGroupValue = $derived(firstGroup ? valueOf(firstGroup) : 0);
  const colorOf = (index: number) => COLORS[index % COLORS.length] ?? '#9b3de1';

  async function load() {
    loading = true;
    error = null;
    try {
      data = await api.reports.summary({
        from: `${month}-01`,
        to: endOfMonth(month),
        groupBy: active.groupBy,
      });
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void month;
    void tab;
    untrack(() => void load());
  });

  function selectTab(next: ChartTab) {
    tab = next;
  }

  function moveMonth(delta: number) {
    month = shiftMonth(month, delta);
  }

  function groupLabel(group: ReportGroup) {
    return group.label === '—' || group.key === 'none' ? 'Sem classificação' : group.label;
  }
</script>

<section class="page charts-page" aria-labelledby="charts-title">
  <Topbar id="charts-title" title="Gráficos" subtitle="Despesas de cartão pelo vencimento da fatura. Demais lançamentos pela data.">
    <a class="button small outline" href="#/reports"><Icon name="reports" size={14} /> Relatórios</a>
  </Topbar>

  <div class="content">
    <div class="card chart-controls" aria-label="Controles dos gráficos">
      <div class="chart-mode-tabs" role="tablist" aria-label="Tipo de gráfico">
        {#each TABS as item (item.id)}
          <button
            type="button"
            class:active={tab === item.id}
            role="tab"
            aria-selected={tab === item.id}
            onclick={() => selectTab(item.id)}
          >{item.label}</button>
        {/each}
      </div>
      <div class="chart-period">
        <button type="button" class="icon-button" aria-label="Mês anterior" onclick={() => moveMonth(-1)}><span aria-hidden="true">‹</span></button>
        <label>
          <span class="sr-only">Mês do gráfico</span>
          <input type="month" bind:value={month} />
        </label>
        <button type="button" class="icon-button" aria-label="Próximo mês" onclick={() => moveMonth(1)}><span aria-hidden="true">›</span></button>
      </div>
    </div>

    <Status {loading} {error} empty={!!data && displayGroups.length === 0} emptyText="Nenhum lançamento encontrado neste mês." onretry={load} />

    {#if !loading && !error && data && displayGroups.length > 0}
      <section class="card chart-main-card" aria-labelledby="chart-main-title">
        <div class="section-heading chart-heading">
          <div>
            <p class="eyebrow">{monthLabel}</p>
            <h2 id="chart-main-title">{active.label}</h2>
            <p>Distribuição dos lançamentos no período selecionado.</p>
          </div>
          <div class="chart-total"><span>Total</span><strong class={tab === 'income' ? 'positive' : 'negative'}>{formatBRL(total)}</strong></div>
        </div>

        <div class="chart-main-layout">
          <Donut
            title=""
            slices={chartGroups.map((group, index) => ({ label: groupLabel(group), value: valueOf(group), color: colorOf(index) }))}
            centerValue={formatBRL(total)}
            centerLabel={tab === 'income' ? 'Receitas' : 'Despesas'}
          />
          <div class="chart-legend-list" aria-label="Detalhamento do gráfico">
            {#each chartGroups as group, index (group.key)}
              {@const amount = valueOf(group)}
              {@const percentage = percentageOf(amount)}
              <div class="chart-legend-item">
                <span class="chart-legend-name"><i style:background={colorOf(index)}></i><span>{groupLabel(group)}</span></span>
                <span class="chart-legend-value"><strong class={tab === 'income' ? 'positive' : 'negative'}>{formatBRL(amount)}</strong><small>{percentage.toFixed(2).replace('.', ',')}%</small></span>
              </div>
            {/each}
          </div>
        </div>
      </section>

      <div class="grid chart-summary-grid">
        <article class="card chart-stat-card"><span class="label">Lançamentos</span><strong>{data.totals.count}</strong><span class="helper">No período selecionado</span></article>
        <article class="card chart-stat-card"><span class="label">Maior categoria</span><strong>{firstGroupLabel}</strong><span class="helper">{formatBRL(firstGroupValue)}</span></article>
        <article class="card chart-stat-card"><span class="label">Minha parte</span><strong>{formatBRL(data.totals.selfExpenseCents)}</strong><span class="helper">Despesas do titular</span></article>
      </div>
    {/if}
  </div>
</section>
