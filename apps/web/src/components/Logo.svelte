<script lang="ts">
  import { cardBrandMark, institutionMark } from '../lib/logos.ts';

  /**
   * Monograma local (sem logos de terceiros): nenhuma requisição externa revela quais
   * bancos o usuário tem.
   */
  interface Props {
    name: string;
    color?: string | null;
    /** Bandeira do cartão (mostrada como selo no canto). */
    brand?: string | null;
    size?: number;
  }
  let { name, color = null, brand, size = 46 }: Props = $props();

  const mark = $derived(institutionMark(name, color));
  const flag = $derived(brand !== undefined ? cardBrandMark(brand, name) : null);
  const label = $derived(
    [mark.key === 'generic' ? null : mark.label, flag?.label].filter(Boolean).join(' · '),
  );
</script>

<span
  class="logo {brand !== undefined ? 'card-badge' : 'account-badge'}"
  style:width="{size}px"
  style:height="{size}px"
  style:flex-basis="{size}px"
  style:border-radius="{Math.round(size * 0.3)}px"
  style:background={mark.bg}
  style:color={mark.fg}
  style:font-size="{Math.round(size * (mark.monogram.length > 2 ? 0.28 : 0.36))}px"
  role={label ? 'img' : undefined}
  aria-label={label || undefined}
  aria-hidden={label ? undefined : 'true'}
  title={label || undefined}
>
  {mark.monogram}
  {#if flag}
    <span class="logo-flag card-brand-corner" style:background={flag.bg} style:color={flag.fg} aria-hidden="true">
      {flag.monogram}
    </span>
  {/if}
</span>
