<script lang="ts">
  import { formatBRL } from '../lib/format.ts';

  interface Slice {
    label: string;
    value: number;
    color: string;
  }
  interface Props {
    title: string;
    slices: Slice[];
    centerValue?: string;
    centerLabel?: string;
  }
  let { title, slices, centerValue = '', centerLabel = '' }: Props = $props();

  const R = 40;
  const C = 2 * Math.PI * R;
  const total = $derived(slices.reduce((a, s) => a + Math.max(0, s.value), 0));
  const arcs = $derived.by(() => {
    let acc = 0;
    return slices.map((s) => {
      const len = total > 0 ? (Math.max(0, s.value) / total) * C : 0;
      const arc = { ...s, len, offset: -acc };
      acc += len;
      return arc;
    });
  });
  const pct = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
</script>

<figure class="chart donut-chart">
  {#if title}<figcaption class="chart-title">{title}</figcaption>{/if}
  <div class="category-layout donut-body">
    <svg viewBox="0 0 100 100" width="120" height="120" aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r={R} fill="none" stroke="var(--panel-3)" stroke-width="14" />
      {#each arcs as a (a.label)}
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke={a.color}
          stroke-width="14"
          stroke-dasharray="{a.len} {C - a.len}"
          stroke-dashoffset={a.offset}
          transform="rotate(-90 50 50)"
        />
      {/each}
      {#if centerValue}
        <text x="50" y="47" text-anchor="middle" class="donut-center-value">{centerValue}</text>
        {#if centerLabel}<text x="50" y="59" text-anchor="middle" class="donut-center-label">{centerLabel}</text>{/if}
      {/if}
    </svg>
    <ul class="legend">
      {#each slices as s (s.label)}
        <li class="legend-row">
          <span class="legend-label"
            ><i class="legend-dot" style:background={s.color} aria-hidden="true"></i>{s.label}</span
          >
          <strong>{formatBRL(s.value)} ({pct(s.value)}%)</strong>
        </li>
      {/each}
    </ul>
  </div>
</figure>
