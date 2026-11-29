<script lang="ts">
  import type { Api } from '../lib/api.ts';
  import { errorMessage } from '../lib/format.ts';
  import type { Alias, AliasEntity } from '../lib/types.ts';

  interface Props {
    api: Pick<Api, 'aliases'>;
    aliases: Alias[];
    entityType: AliasEntity;
    entityId: string;
    onchange: () => void;
  }
  let { api, aliases, entityType, entityId, onchange }: Props = $props();
  let text = $state('');
  let error = $state<string | null>(null);
  const mine = $derived(aliases.filter((a) => a.entityType === entityType && a.entityId === entityId));

  async function add(e: SubmitEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    error = null;
    try {
      await api.aliases.create({ entityType, entityId, alias: text.trim() });
      text = '';
      onchange();
    } catch (err) {
      error = errorMessage(err);
    }
  }
  async function remove(id: string) {
    error = null;
    try {
      await api.aliases.remove(id);
      onchange();
    } catch (err) {
      error = errorMessage(err);
    }
  }
</script>

<div class="aliases">
  <span class="small muted">Apelidos:</span>
  {#each mine as a (a.id)}
    <span class="tag"
      >{a.alias}
      <button type="button" class="tag-x" aria-label={`Remover apelido ${a.alias}`} onclick={() => remove(a.id)}
        >✕</button
      ></span
    >
  {/each}
  <form class="inline-form" onsubmit={add}>
    <label class="sr-only" for={`alias-${entityId}`}>Novo apelido</label>
    <input id={`alias-${entityId}`} bind:value={text} maxlength="60" placeholder="novo apelido" />
    <button type="submit" class="button small">Adicionar</button>
  </form>
  {#if error}<p class="error-text small" role="alert">{error}</p>{/if}
</div>
