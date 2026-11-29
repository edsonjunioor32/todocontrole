<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    onclose: () => void;
    children: Snippet;
  }
  let { title, onclose, children }: Props = $props();
  let dialog: HTMLDialogElement | undefined = $state();
  const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;

  $effect(() => {
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.open = true;
  });
</script>

<dialog
  bind:this={dialog}
  class="modal"
  aria-labelledby={titleId}
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
>
  <header class="modal-head">
    <h2 id={titleId}>{title}</h2>
    <button type="button" class="btn ghost icon" aria-label="Fechar" onclick={onclose}>✕</button>
  </header>
  {@render children()}
</dialog>
