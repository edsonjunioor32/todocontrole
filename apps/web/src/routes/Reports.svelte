<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import BarChart from '../components/BarChart.svelte';
  import Donut from '../components/Donut.svelte';
  import Drilldown from '../components/Drilldown.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { errorMessage, formatBRL, formatDate, formatMonth, today } from '../lib/format.ts';
  import { PERIOD_LABEL, presetRange, type PeriodPreset } from '../lib/periods.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import type { ReportGroup, ReportGroupBy, ReportSummary } from '../lib/types.ts';

  const GROUP_LABEL: Record<ReportGroupBy, string> = {
    category: 'Categoria',
    month: 'Mês',
    card: 'Cartão',
    account: 'Conta',
    person: 'Pessoa',
  };

  let preset = $state<PeriodPreset>('month');
  let customFrom = $state(presetRange('month', today()).from);
  let customTo = $state(presetRange('month', today()).to);
  let groupBy = $state<ReportGroupBy>('category');
  let data = $state<ReportSummary | null>(null);
  let refs = $state<Refs | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let drill = $state<ReportGroup | null>(null);

  const range = $derived(
    preset === 'custom' ? { from: customFrom, to: customTo } : presetRange(preset, today()),
  );

  async function load() {
    const { from, to } = range;
    if (!from || !to || from > to) {
      error = 'Período inválido: a data inicial deve ser anterior à final.';
      loading = false;
      return;
    }
    loading = true;
    error = null;
    try {
      const [r, s] = await Promise.all([
        refs ? Promise.resolve(refs) : loadRefs(api),
        api.reports.summary({ from, to, groupBy }),
      ]);
      refs = r;
      data = s;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void range.from;
    void range.to;
    void groupBy;
    untrack(() => void load());
  });

  const label = (g: ReportGroup) => (groupBy === 'month' ? formatMonth(g.key) : g.label);
  const groups = $derived(
    (data?.groups ?? []).filter((g) => g.netExpenseCents !== 0 || g.incomeCents !== 0),
  );
</script>

<section class="page" aria-labelledby="rep-title">
  <Topbar id="rep-title" title="Relatórios & Analytics" subtitle="Métricas detalhadas para guiar suas decisões" />
  <div class="content">

  <form class="card section" onsubmit={(e) => e.preventDefault()} aria-label="Filtros do relatório">
    <div class="section-heading">
      <div><h2>Filtros do relatório</h2><p>Despesas de cartão pelo vencimento da fatura. Demais lançamentos pela data.</p></div>
      <span class="summary-card-badge" aria-hidden="true">⌁</span>
    </div>
    <div class="filter-grid report-filter-grid">
      <label class="field filter-field"><span>Período</span><select bind:value={preset}>{#each Object.entries(PERIOD_LABEL) as [k, v] (k)}<option value={k}>{v}</option>{/each}</select></label>
      {#if preset === 'custom'}
        <label class="field filter-field"><span>De</span><input type="date" bind:value={customFrom} /></label>
        <label class="field filter-field"><span>Até</span><input type="date" bind:value={customTo} /></label>
      {/if}
      <label class="field filter-field"><span>Agrupar por</span><select bind:value={groupBy}>{#each Object.entries(GROUP_LABEL) as [k, v] (k)}<option value={k}>{v}</option>{/each}</select></label>
    </div>
  </form>

  <Status {loading} {error} empty={!!data && data.totals.count === 0} emptyText="Nenhum lançamento no período." onretry={load} />

  {#if !loading && !error && data && data.totals.count > 0}
    {@const t = data.totals}
    <p class="muted small">{formatDate(data.from)} a {formatDate(data.to)} · {t.count} lançamento(s)</p>
    <div class="grid summary-grid">
      <article class="card summary-card expense"><div class="summary-card-header"><span class="label">Despesas no período</span><span class="summary-card-badge">↓</span></div><div class="value negative">{formatBRL(t.expenseCents)}</div><div class="helper">Total bruto de saídas</div></article>
      <article class="card summary-card income"><div class="summary-card-header"><span class="label">Receitas no período</span><span class="summary-card-badge">↑</span></div><div class="value positive">{formatBRL(t.incomeCents)}</div><div class="helper">Entradas confirmadas</div></article>
      <article class="card summary-card limit"><div class="summary-card-header"><span class="label">Despesa líquida</span><span class="summary-card-badge">◐</span></div><div class="value negative">{formatBRL(t.netExpenseCents)}</div><div class="helper">Após estornos e créditos</div></article>
      <article class="card summary-card net-balance"><div class="summary-card-header"><span class="label">Minha parte</span><span class="summary-card-badge">◆</span></div><div class="value accent">{formatBRL(t.selfExpenseCents)}</div><div class="helper">Terceiros: {formatBRL(t.thirdPartyExpenseCents)}</div></article>
    </div>

    {#if groups.length > 0}
      <div class="grid two-column" style:margin-bottom="24px">
        <section class="card section">
          <div class="section-heading"><div><h2>Ranking de Despesas por {GROUP_LABEL[groupBy]}</h2><p>Detalhamento do período selecionado</p></div><span class="summary-card-badge">▥</span></div>
          <BarChart title="Despesa líquida por {GROUP_LABEL[groupBy].toLowerCase()}" items={groups.map((g) => ({ key: g.key, label: label(g), value: g.netExpenseCents }))} />
          <div class="report-bars" aria-label="Ranking resumido">
            {#each groups.slice(0, 6) as g (g.key)}<div class="report-bar-row"><span class="report-label">{label(g)}</span><div class="report-bar"><span style:width="{groups[0]?.netExpenseCents ? Math.min(100, (g.netExpenseCents / groups[0].netExpenseCents) * 100) : 0}%"></span></div><strong>{formatBRL(g.netExpenseCents)}</strong></div>{/each}
          </div>
        </section>
        <section class="card section">
          <div class="section-heading"><div><h2>Fluxo Consolidado</h2><p>Entradas, saídas e composição da despesa</p></div></div>
          <Donut title="Despesa líquida: titular × terceiros" slices={[{ label: 'Minha parte', value: t.selfExpenseCents, color: 'var(--accent)' }, { label: 'Terceiros', value: t.thirdPartyExpenseCents, color: 'var(--indigo)' }]} />
          <div class="budget-list">
            <div class="budget-row"><div><strong>Receitas</strong><span class="positive">{formatBRL(t.incomeCents)}</span></div><div class="progress teal"><span style:width="100%"></span></div></div>
            <div class="budget-row"><div><strong>Despesas líquidas</strong><span class="negative">{formatBRL(t.netExpenseCents)}</span></div><div class="progress red"><span style:width="{t.incomeCents ? Math.min(100, (t.netExpenseCents / t.incomeCents) * 100) : 0}%"></span></div></div>
          </div>
        </section>
      </div>
      <article class="card section">
        <div class="section-heading"><div><h2>Grupos detalhados</h2><p>Selecione um grupo para ver os lançamentos relacionados</p></div></div>
        <ul class="list">
          {#each groups as g (g.key)}<li><button type="button" class="drill item" onclick={() => (drill = g)}><span class="item-main"><strong>{label(g)}</strong><span class="muted small">{g.count} lanç. · minha parte {formatBRL(g.selfExpenseCents)} · terceiros {formatBRL(g.thirdPartyExpenseCents)}{#if g.incomeCents} · receitas {formatBRL(g.incomeCents)}{/if}</span></span><span class="item-side">{formatBRL(g.netExpenseCents)}</span></button></li>{/each}
        </ul>
      </article>
    {/if}
  {/if}
  </div>
</section>

{#if drill && data}
  <Drilldown
    title="{GROUP_LABEL[groupBy]}: {label(drill)}"
    from={data.from}
    to={data.to}
    {groupBy}
    groupKey={drill.key}
    {refs}
    onclose={() => (drill = null)}
  />
{/if}
