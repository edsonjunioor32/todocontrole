<script lang="ts">
  import { formatBRL } from '../lib/format.ts';

  interface ChartItem {
    key: string;
    label: string;
    value: number;
  }
  interface Props {
    title: string;
    items: ChartItem[];
  }
  let { title, items }: Props = $props();

  const max = $derived(Math.max(1, ...items.map((i) => Math.abs(i.value))));
  const id = `bar-${Math.random().toString(36).slice(2, 8)}`;
  const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
</script>

<figure class="chart" aria-labelledby="{id}-cap">
  <figcaption id="{id}-cap" class="chart-title">{title}</figcaption>
  <!-- barras no padrão .report-bars do v1; a tabela abaixo carrega o conteúdo para leitores de tela -->
  <div class="report-bars" aria-hidden="true">
    {#each items as it (it.key)}
      <div class="report-bar-row">
        <span class="report-bar-label">{short(it.label)}</span>
        <div class="report-bar"><span style:width="{Math.max(2, (Math.abs(it.value) / max) * 100)}%"></span></div>
        <strong>{formatBRL(it.value)}</strong>
      </div>
    {/each}
  </div>
  <table class="sr-only">
    <caption>{title}</caption>
    <thead><tr><th scope="col">Grupo</th><th scope="col">Valor</th></tr></thead>
    <tbody>
      {#each items as it (it.key)}
        <tr><th scope="row">{it.label}</th><td>{formatBRL(it.value)}</td></tr>
      {/each}
    </tbody>
  </table>
</figure>
