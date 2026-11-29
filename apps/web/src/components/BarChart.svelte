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

  const ROW = 34;
  const LABEL_W = 130;
  const W = 520;
  const max = $derived(Math.max(1, ...items.map((i) => Math.abs(i.value))));
  const height = $derived(items.length * ROW + 8);
  const id = `bar-${Math.random().toString(36).slice(2, 8)}`;
  const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
</script>

<figure class="chart" aria-labelledby="{id}-cap">
  <figcaption id="{id}-cap" class="section-title">{title}</figcaption>
  <!-- gráfico decorativo; a tabela abaixo carrega o mesmo conteúdo para leitores de tela -->
  <svg viewBox="0 0 {W} {height}" width="100%" aria-hidden="true" focusable="false">
    {#each items as it, i (it.key)}
      {@const w = Math.max(2, (Math.abs(it.value) / max) * (W - LABEL_W - 90))}
      <g transform="translate(0 {i * ROW + 4})">
        <text x="0" y="19" class="chart-label">{short(it.label)}</text>
        <rect x={LABEL_W} y="4" width={w} height="22" rx="4" class="chart-bar" />
        <text x={LABEL_W + w + 6} y="19" class="chart-value">{formatBRL(it.value)}</text>
      </g>
    {/each}
  </svg>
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
