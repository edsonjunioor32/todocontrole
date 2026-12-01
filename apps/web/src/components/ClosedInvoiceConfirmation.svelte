<script lang="ts">
  import Modal from './Modal.svelte';

  let { onanswer, batch = false }: { onanswer: (confirmed: boolean) => void; batch?: boolean } = $props();
</script>

<Modal title="Fatura fechada" onclose={() => onanswer(false)}>
  <p>
    {#if batch}
      A seleção inclui lançamentos de fatura fechada ou paga. Continuar com a troca de categoria
      para toda a seleção, incluindo essas faturas?
    {:else}
      Este lançamento está em fatura já fechada/paga. Alterar mesmo assim? Os valores a receber
      serão recalculados.
    {/if}
  </p>
  <div class="modal-actions">
    <button type="button" class="button danger" onclick={() => onanswer(true)}>
      Alterar mesmo assim
    </button>
    <button type="button" class="button ghost" onclick={() => onanswer(false)}>Cancelar</button>
  </div>
</Modal>

<style>
  .modal-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
