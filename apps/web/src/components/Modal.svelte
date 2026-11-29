<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  /**
   * Mesmo markup do `modalShell` do app v1 (.modal-backdrop > .modal > .modal-header),
   * dentro de um <dialog> nativo para manter foco preso, Esc e leitura por leitores de tela.
   */
  interface Props {
    title: string;
    subtitle?: string;
    onclose: () => void;
    children: Snippet;
  }
  let { title, subtitle = '', onclose, children }: Props = $props();
  let dialog: HTMLDialogElement | undefined = $state();
  const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;

  $effect(() => {
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.open = true;
  });

  function onBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) onclose();
  }
</script>

<dialog
  bind:this={dialog}
  class="modal-host"
  aria-modal="true"
  aria-labelledby={titleId}
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="modal-backdrop" onclick={onBackdrop}>
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2 id={titleId}>{title}</h2>
          {#if subtitle}<p>{subtitle}</p>{/if}
        </div>
        <button type="button" class="icon-button" aria-label="Fechar" onclick={onclose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      {@render children()}
    </div>
  </div>
</dialog>
