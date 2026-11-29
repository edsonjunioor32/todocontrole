<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Status from '../components/Status.svelte';
  import Topbar from '../components/Topbar.svelte';
  import { errorMessage, formatDate } from '../lib/format.ts';
  import { api } from '../lib/session.svelte.ts';
  import type { TelegramStatus } from '../lib/types.ts';

  let status = $state<TelegramStatus | null>(null);
  let pairing = $state<{ code: string; expiresAt: string } | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let message = $state<string | null>(null);
  let confirmDisconnect = $state(false);

  const expiresAt = $derived(
    pairing
      ? new Date(pairing.expiresAt).toLocaleTimeString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '',
  );

  async function loadStatus() {
    loading = true;
    error = null;
    try {
      status = await api.telegram.status();
    } catch (err) {
      status = null;
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    untrack(() => void loadStatus());
  });

  async function generateCode() {
    busy = true;
    error = null;
    message = null;
    try {
      pairing = await api.telegram.pairingCode();
      message = 'Código gerado. Envie-o ao bot no Telegram.';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function disconnect() {
    busy = true;
    error = null;
    message = null;
    try {
      const result = await api.telegram.revoke();
      pairing = null;
      message =
        result.revoked > 0
          ? 'Telegram desconectado com sucesso.'
          : 'Nenhuma conexão ativa foi encontrada.';
      await loadStatus();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
      confirmDisconnect = false;
    }
  }
</script>

<section class="page" aria-labelledby="telegram-title">
  <Topbar
    id="telegram-title"
    title="Telegram"
    subtitle="Registre lançamentos por mensagens simples, direto pelo seu bot"
  >
    <button type="button" class="button ghost" onclick={loadStatus} disabled={loading || busy}>
      <Icon name="transactions" size={16} />
      Atualizar status
    </button>
  </Topbar>

  <div class="content">
    {#if message}<p class="ok-text" role="status">{message}</p>{/if}

    <div class="telegram-layout">
      <section class="card telegram-card telegram-intake">
        <div class="eyebrow">Entrada rápida</div>
        <h2>Escreva como você fala</h2>
        <p>Conecte o bot e envie mensagens simples. O Todo Controle identifica valor, tipo, data, conta, cartão, categoria e parcelas.</p>
        <div class="telegram-examples" aria-label="Exemplos de mensagens">
          <span class="example-chip">mercado 230 nubank</span>
          <span class="example-chip">salário 2500 hoje</span>
          <span class="example-chip">lava louça 1600 em 10x</span>
        </div>
        <div class="callout">
          <strong>Como funciona</strong>
          <p class="muted small">Depois do pareamento, cada mensagem enviada ao bot vira um lançamento e aparece nas transações.</p>
        </div>
      </section>

      <section class="card telegram-card telegram-status-card">
        <div class="section-heading">
          <div>
            <p class="eyebrow">Conexão</p>
            <h2>Status do Telegram</h2>
          </div>
          <span class="telegram-mark" aria-hidden="true"><Icon name="people" size={24} /></span>
        </div>

        <Status loading={loading} error={error} />
        {#if !loading && !error && status}
          <div class="telegram-connection-status" aria-live="polite">
            <span class:connected={status.linked} class="status-dot"></span>
            <div>
              <strong>{status.linked ? 'Conectado' : 'Não conectado'}</strong>
              {#if status.linked && status.linkedAt}
                <p class="muted small">Desde {formatDate(status.linkedAt.slice(0, 10))}</p>
              {:else}
                <p class="muted small">Conecte o bot para começar a registrar lançamentos.</p>
              {/if}
            </div>
          </div>
        {/if}

        <div class="actions wrap">
          <button type="button" class="button primary" onclick={generateCode} disabled={busy}>
            <Icon name="plus" size={16} />
            {pairing ? 'Gerar novo código' : 'Gerar código de pareamento'}
          </button>
          <button
            type="button"
            class="button danger"
            onclick={() => (confirmDisconnect = true)}
            disabled={busy || !status?.linked}
          >
            Desconectar Telegram
          </button>
        </div>
      </section>

      <section class="card telegram-card">
        <div class="section-heading">
          <div>
            <p class="eyebrow">Pareamento</p>
            <h2>Como conectar</h2>
          </div>
          <span class="telegram-step" aria-hidden="true">01</span>
        </div>
        <ol class="telegram-steps">
          <li><span>1</span><p>Gere um código de pareamento nesta tela.</p></li>
          <li><span>2</span><p>Abra o bot do Todo Controle no Telegram.</p></li>
          <li><span>3</span><p>Envie <code>/start</code> seguido do código gerado.</p></li>
        </ol>
        <p class="muted small">Depois de conectado, escreva mensagens como “mercado 230 nubank”.</p>
      </section>
    </div>

    {#if pairing}
      <article class="card section telegram-card pairing-card" aria-live="polite">
        <div>
          <p class="eyebrow">Código temporário</p>
          <h2>Envie este comando ao bot</h2>
          <p class="muted">O código expira às {expiresAt}.</p>
        </div>
        <div class="pairing-command">
          <code>/start {pairing.code}</code>
          <button
            type="button"
            class="button ghost small"
            onclick={() => navigator.clipboard?.writeText(`/start ${pairing?.code}`)}
            aria-label="Copiar comando de pareamento"
          >
            Copiar
          </button>
        </div>
      </article>
    {/if}
  </div>
</section>

{#if confirmDisconnect}
  <Modal
    title="Desconectar Telegram?"
    subtitle="O bot deixará de registrar novos lançamentos nesta conta."
    onclose={() => (confirmDisconnect = false)}
  >
    <div class="modal-body">
      <p>Você poderá gerar um novo código de pareamento quando quiser conectar novamente.</p>
      <div class="actions wrap modal-actions">
        <button type="button" class="button ghost" onclick={() => (confirmDisconnect = false)}>
          Cancelar
        </button>
        <button type="button" class="button danger" onclick={disconnect} disabled={busy}>
          {busy ? 'Desconectando…' : 'Sim, desconectar'}
        </button>
      </div>
    </div>
  </Modal>
{/if}
