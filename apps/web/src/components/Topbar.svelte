<script lang="ts">
  import type { Snippet } from 'svelte';
  import { theme } from '../lib/theme.svelte.ts';
  import Icon from './Icon.svelte';

  /** Cabeçalho de página idêntico ao `renderTopbar` do app v1. */
  interface Props {
    title: string;
    subtitle?: string;
    id?: string;
    children?: Snippet;
  }
  let { title, subtitle = '', id, children }: Props = $props();
  const dark = $derived(theme.current === 'dark');
</script>

<header class="topbar">
  <div class="topbar-header">
    <h1 {id}>{title}</h1>
    {#if subtitle}<p>{subtitle}</p>{/if}
  </div>
  <div class="topbar-actions">
    <button
      type="button"
      class="theme-toggle-button"
      title="Alternar tema claro/escuro"
      aria-label="Alternar tema"
      onclick={() => theme.toggle()}
    >
      <Icon name={dark ? 'sun' : 'moon'} size={16} />
      <span>{dark ? 'Claro' : 'Escuro'}</span>
    </button>
    {@render children?.()}
  </div>
</header>
