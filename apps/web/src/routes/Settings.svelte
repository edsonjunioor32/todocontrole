<script lang="ts">
  import { api } from '../lib/session.svelte.ts';
  import { errorMessage } from '../lib/format.ts';

  let code = $state<{ code: string; expiresAt: string } | null>(null);
  let busy = $state(false);
  let msg = $state<string | null>(null);
  let error = $state<string | null>(null);

  const expires = $derived(
    code
      ? new Date(code.expiresAt).toLocaleTimeString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '',
  );

  async function run(fn: () => Promise<void>) {
    busy = true;
    error = null;
    msg = null;
    try {
      await fn();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  const generate = () =>
    run(async () => {
      code = await api.telegram.pairingCode();
    });
  const revoke = () =>
    run(async () => {
      if (!confirm('Desconectar o Telegram deste app?')) return;
      const r = await api.telegram.revoke();
      code = null;
      msg = r.revoked > 0 ? 'Telegram desconectado.' : 'Nenhuma conexão ativa encontrada.';
    });
  const logout = () => run(() => api.logout());
</script>

<section class="page" aria-labelledby="set-title">
  <header class="page-head"><h1 id="set-title">Configurações</h1></header>

  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  {#if error}<p class="error-text" role="alert">{error}</p>{/if}

  <div class="grid">
    <article class="panel">
      <h2>Telegram</h2>
      <p class="muted">Gere um código e envie ao bot para conectar sua conta.</p>
      {#if code}
        <div class="pairing" aria-live="polite">
          <p>Envie ao bot:</p>
          <p class="code"><code>/start {code.code}</code></p>
          <p class="muted small">Válido até {expires}.</p>
        </div>
      {/if}
      <div class="actions wrap">
        <button type="button" class="btn primary" onclick={generate} disabled={busy}>
          {code ? 'Gerar novo código' : 'Gerar código de pareamento'}
        </button>
        <button type="button" class="btn danger" onclick={revoke} disabled={busy}
          >Desconectar Telegram</button
        >
      </div>
      <p class="muted small">
        A API ainda não expõe o status da conexão; confirme no próprio bot.
      </p>
    </article>

    <article class="panel">
      <h2>Exportar dados</h2>
      <p class="muted">A exportação ainda não está disponível na API.</p>
    </article>

    <article class="panel">
      <h2>Sessão</h2>
      <button type="button" class="btn danger" onclick={logout} disabled={busy}>Sair</button>
    </article>
  </div>
</section>
