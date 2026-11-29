<script lang="ts">
  import type { Api } from '../lib/api.ts';
  import { errorMessage } from '../lib/format.ts';

  interface Props {
    api: Pick<Api, 'login'>;
    onlogin: () => void;
  }
  let { api, onlogin }: Props = $props();
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!password) {
      error = 'Informe a senha';
      return;
    }
    busy = true;
    error = null;
    try {
      await api.login(password);
      password = '';
      onlogin();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <form class="card section login-card" onsubmit={submit} novalidate>
    <img src="./icon-192.svg" alt="" width="56" height="56" />
    <h1>Todo Controle</h1>
    <p class="muted">Entre com a sua senha para continuar.</p>
    <label class="field">
      <span>Senha</span>
      <input
        type="password"
        name="password"
        autocomplete="current-password"
        bind:value={password}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? 'login-error' : undefined}
        required
      />
    </label>
    {#if error}<p id="login-error" class="error-text" role="alert">{error}</p>{/if}
    <button type="submit" class="button primary block" disabled={busy}>
      {busy ? 'Entrando…' : 'Entrar'}
    </button>
  </form>
</main>
