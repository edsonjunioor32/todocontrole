<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import { api } from '../lib/session.svelte.ts';
  import { errorMessage, formatDate } from '../lib/format.ts';
  import { loadRefs, type Refs } from '../lib/refs.ts';
  import type { TelegramStatus } from '../lib/types.ts';
  import BackupPanel from './data/BackupPanel.svelte';
  import DangerZone from './data/DangerZone.svelte';
  import StatementImport from './data/StatementImport.svelte';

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

  let tg = $state<TelegramStatus | null>(null);
  let tgError = $state<string | null>(null);
  let refs = $state<Refs | null>(null);

  async function loadStatus() {
    tgError = null;
    try {
      tg = await api.telegram.status();
    } catch (err) {
      tgError = errorMessage(err);
    }
  }
  $effect(() => {
    untrack(() => {
      void loadStatus();
      loadRefs(api)
        .then((r) => (refs = r))
        .catch((err: unknown) => (error = errorMessage(err)));
    });
  });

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
      await loadStatus();
    });
  const logout = () => run(() => api.logout());
</script>

<section class="page" aria-labelledby="set-title">
  <Topbar id="set-title" title="Configurações & Dados" subtitle="Gerencie seus dados, backups e preferências" />
  <div class="content">

  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  {#if error}<p class="error-text" role="alert">{error}</p>{/if}

  <div class="grid auto-grid">
    <article class="card section">
      <div class="section-heading">
        <div><h2>Telegram</h2><p>Conecte mensagens ao seu controle financeiro</p></div>
      </div>
      <p aria-live="polite">
        {#if tgError}<span class="error-text">Status indisponível: {tgError}</span>
        {:else if !tg}<span class="muted">Verificando conexão…</span>
        {:else if tg.linked}<span class="badge paid">Conectado</span>
          {#if tg.linkedAt}<span class="muted small"> desde {formatDate(tg.linkedAt.slice(0, 10))}</span>{/if}
        {:else}<span class="badge pending">Não conectado</span>{/if}
      </p>
      <p class="muted">Gere um código e envie ao bot para conectar sua conta.</p>
      {#if code}
        <div class="pairing" aria-live="polite">
          <p>Envie ao bot:</p>
          <p class="code"><code>/start {code.code}</code></p>
          <p class="muted small">Válido até {expires}.</p>
        </div>
      {/if}
      <div class="actions wrap">
        <button type="button" class="button primary" onclick={generate} disabled={busy}>
          {code ? 'Gerar novo código' : 'Gerar código de pareamento'}
        </button>
        <button type="button" class="button danger" onclick={revoke} disabled={busy || tg?.linked === false}
          >Desconectar Telegram</button
        >
        <button type="button" class="button ghost" onclick={loadStatus}>Atualizar status</button>
      </div>
    </article>

    <article class="card section">
      <div class="section-heading">
        <div><h2>Sessão</h2><p>Controle o acesso atual ao aplicativo</p></div>
      </div>
      <button type="button" class="button danger" onclick={logout} disabled={busy}>Sair</button>
    </article>
  </div>

  <h2 class="section-title" id="dados">Dados</h2>
  <div class="grid auto-grid">
    <BackupPanel {api} />
    {#if refs}<StatementImport {api} {refs} />{/if}
    <DangerZone {api} />
  </div>
  </div>
</section>
