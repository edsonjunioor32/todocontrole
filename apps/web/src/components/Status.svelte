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
  <p class="empty state-loading" role="status" aria-live="polite">Carregando…</p>
{:else if error}
  <div class="empty state-error" role="alert">
    <p>{error}</p>
    {#if onretry}<button type="button" class="button outline" onclick={onretry}>Tentar de novo</button>{/if}
  </div>
{:else if empty}
  <p class="empty">{emptyText}</p>
{/if}
