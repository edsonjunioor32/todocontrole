<script lang="ts">
  interface Props {
    /** Frase exata que o usuário precisa digitar. */
    phrase: string;
    label?: string;
    value?: string;
  }
  let { phrase, label = 'Para confirmar, digite', value = $bindable('') }: Props = $props();
  const id = `confirm-${Math.random().toString(36).slice(2, 8)}`;
  const matches = $derived(value.trim() === phrase);
</script>

<div class="field">
  <label for={id}>{label} <strong>{phrase}</strong></label>
  <input
    {id}
    type="text"
    autocomplete="off"
    autocapitalize="characters"
    spellcheck="false"
    bind:value
    aria-describedby="{id}-hint"
    aria-invalid={value.length > 0 && !matches ? 'true' : undefined}
  />
  <small id="{id}-hint" class="muted small" aria-live="polite">
    {matches ? 'Confirmação correta.' : 'O botão só é liberado com o texto exato.'}
  </small>
</div>
