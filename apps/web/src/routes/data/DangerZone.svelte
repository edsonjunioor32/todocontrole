<script lang="ts">
  import ConfirmTyping from '../../components/ConfirmTyping.svelte';
  import { DELETE_ALL_CONFIRMATION, type Api } from '../../lib/api.ts';
  import { errorMessage } from '../../lib/format.ts';

  interface Props {
    api: Api;
  }
  let { api }: Props = $props();

  let typed = $state('');
  let busy = $state(false);
  let msg = $state<string | null>(null);
  let error = $state<string | null>(null);
  const ok = $derived(typed.trim() === DELETE_ALL_CONFIRMATION);

  async function run(e: SubmitEvent) {
    e.preventDefault();
    if (!ok) return;
    busy = true;
    error = null;
    msg = null;
    try {
      const r = await api.transactions.deleteAll(DELETE_ALL_CONFIRMATION);
      msg = `${r.deleted} lançamento(s) excluído(s).`;
      typed = '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<article class="card section danger-zone" aria-labelledby="danger-title">
  <div class="section-heading">
    <div><h2 id="danger-title">Zona de atenção</h2><p>Operações irreversíveis exigem confirmação.</p></div>
  </div>
  <h3>Excluir todos os lançamentos</h3>
  <p class="muted">
    Remove todos os lançamentos (cadastros, metas e orçamentos continuam). Faça um backup antes.
  </p>
  <form class="form" onsubmit={run}>
    <ConfirmTyping phrase={DELETE_ALL_CONFIRMATION} bind:value={typed} />
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
    <button type="submit" class="button danger" disabled={!ok || busy}>Excluir todos os lançamentos</button>
  </form>
</article>
