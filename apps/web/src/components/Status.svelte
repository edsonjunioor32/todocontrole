<script lang="ts">
  interface Props {
    loading: boolean;
    error: string | null;
    empty?: boolean;
    emptyText?: string;
    onretry?: () => void;
  }
  let { loading, error, empty = false, emptyText = 'Nada por aqui ainda.', onretry }: Props =
    $props();
</script>

{#if loading}
  <p class="status" role="status" aria-live="polite">Carregando…</p>
{:else if error}
  <div class="status error" role="alert">
    <p>{error}</p>
    {#if onretry}<button type="button" class="btn" onclick={onretry}>Tentar de novo</button>{/if}
  </div>
{:else if empty}
  <p class="status empty">{emptyText}</p>
{/if}
