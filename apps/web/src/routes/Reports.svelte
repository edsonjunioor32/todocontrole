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

  <form class="card section form filters" onsubmit={(e) => e.preventDefault()} aria-label="Filtros do relatório">
    <div class="row">
      <label class="field">
        <span>Período</span>
        <select bind:value={preset}>
          {#each Object.entries(PERIOD_LABEL) as [k, v] (k)}<option value={k}>{v}</option>{/each}
        </select>
      </label>
      {#if preset === 'custom'}
        <label class="field"><span>De</span><input type="date" bind:value={customFrom} /></label>
        <label class="field"><span>Até</span><input type="date" bind:value={customTo} /></label>
      {/if}
      <label class="field">
        <span>Agrupar por</span>
        <select bind:value={groupBy}>
          {#each Object.entries(GROUP_LABEL) as [k, v] (k)}<option value={k}>{v}</option>{/each}
        </select>
      </label>
    </div>
  </form>

  <Status {loading} {error} empty={!!data && data.totals.count === 0} emptyText="Nenhum lançamento no período." onretry={load} />

  {#if !loading && !error && data && data.totals.count > 0}
    {@const t = data.totals}
    <p class="muted small">{formatDate(data.from)} a {formatDate(data.to)} · {t.count} lançamento(s)</p>
    <div class="grid auto-grid">
      <article class="card section">
        <h2>Totais</h2>
        <ul class="plain">
          <li><span>Despesas</span><strong>{formatBRL(t.expenseCents)}</strong></li>
          <li><span>Estornos / créditos</span><strong>{formatBRL(t.refundCents)}</strong></li>
          <li><span>Despesa líquida</span><strong>{formatBRL(t.netExpenseCents)}</strong></li>
          <li><span>Receitas</span><strong class="positive">{formatBRL(t.incomeCents)}</strong></li>
        </ul>
      </article>
      <article class="card section">
        <Donut
          title="Despesa líquida: titular × terceiros"
          slices={[
            { label: 'Minha parte', value: t.selfExpenseCents, color: 'var(--accent)' },
            { label: 'Terceiros', value: t.thirdPartyExpenseCents, color: 'var(--indigo)' },
          ]}
        />
      </article>
    </div>

    {#if groups.length > 0}
      <article class="card section">
        <BarChart
          title="Despesa líquida por {GROUP_LABEL[groupBy].toLowerCase()}"
          items={groups.map((g) => ({ key: g.key, label: label(g), value: g.netExpenseCents }))}
        />
        <h2 class="section-title">Grupos (selecione para ver os lançamentos)</h2>
        <ul class="list">
          {#each groups as g (g.key)}
            <li>
              <button type="button" class="drill item" onclick={() => (drill = g)}>
                <span class="item-main">
                  <strong>{label(g)}</strong>
                  <span class="muted small">
                    {g.count} lanç. · minha parte {formatBRL(g.selfExpenseCents)} · terceiros {formatBRL(
                      g.thirdPartyExpenseCents,
                    )}
                    {#if g.incomeCents}· receitas {formatBRL(g.incomeCents)}{/if}
                  </span>
                </span>
                <span class="item-side">{formatBRL(g.netExpenseCents)}</span>
              </button>
            </li>
          {/each}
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
