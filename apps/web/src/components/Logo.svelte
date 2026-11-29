<script lang="ts">
  import { cardBrandMark, debounceLogoUrl, institutionMark } from '../lib/logos.ts';

  /**
   * Usa o logo remoto da Debounce quando o banco/bandeira é conhecido e mantém o monograma
   * local como fallback para nomes personalizados ou quando o endpoint não responde.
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
  const markUrl = $derived(debounceLogoUrl(mark));
  const flagUrl = $derived(debounceLogoUrl(flag));
  let failedUrls = $state<string[]>([]);
  const showMarkLogo = $derived(Boolean(markUrl && !failedUrls.includes(markUrl)));
  const showFlagLogo = $derived(Boolean(flagUrl && !failedUrls.includes(flagUrl)));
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
  {#if showMarkLogo && markUrl}
    <img class="logo-image" src={markUrl} alt="" aria-hidden="true" referrerpolicy="no-referrer" onerror={() => (failedUrls = [...failedUrls, markUrl])} />
  {:else}
    {mark.monogram}
  {/if}
  {#if flag}
    <span class="logo-flag card-brand-corner" style:background={flag.bg} style:color={flag.fg} aria-hidden="true">
      {#if showFlagLogo && flagUrl}
        <img class="logo-flag-image" src={flagUrl} alt="" aria-hidden="true" referrerpolicy="no-referrer" onerror={() => (failedUrls = [...failedUrls, flagUrl])} />
      {:else}
        {flag.monogram}
      {/if}
    </span>
  {/if}
</span>
