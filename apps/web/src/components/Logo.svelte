<script lang="ts">
  import { cardBrandMark, institutionMark } from '../lib/logos.ts';

  interface Props {
    name: string;
    color?: string | null;
    /** Bandeira do cartão (mostrada como selo no canto). */
    brand?: string | null;
    size?: number;
  }
  let { name, color = null, brand, size = 32 }: Props = $props();

  const mark = $derived(institutionMark(name, color));
  const flag = $derived(brand !== undefined ? cardBrandMark(brand, name) : null);
  const label = $derived(
    [mark.key === 'generic' ? null : mark.label, flag?.label].filter(Boolean).join(' · '),
  );
</script>

<span
  class="logo"
  style:width="{size}px"
  style:height="{size}px"
  style:background={mark.bg}
  style:color={mark.fg}
  style:font-size="{Math.round(size * (mark.monogram.length > 2 ? 0.3 : 0.4))}px"
  role={label ? 'img' : undefined}
  aria-label={label || undefined}
  aria-hidden={label ? undefined : 'true'}
  title={label || undefined}
>
  {mark.monogram}
  {#if flag}
    <span class="logo-flag" style:background={flag.bg} style:color={flag.fg} aria-hidden="true"
      >{flag.monogram}</span
    >
  {/if}
</span>
