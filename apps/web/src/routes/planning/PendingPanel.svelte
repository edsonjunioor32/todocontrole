<script lang="ts">
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import Logo from '../../components/Logo.svelte';
  import Status from '../../components/Status.svelte';
  import type { Api } from '../../lib/api.ts';
  import { centsToInput, currentMonth, errorMessage, formatBRL, formatDate } from '../../lib/format.ts';
  import { shiftMonth } from '../../lib/periods.ts';
  import { nameOf, type Refs } from '../../lib/refs.ts';
  import type { Transaction } from '../../lib/types.ts';

  interface Props {
    api: Api;
    refs: Refs;
    /** Muda para forçar recarga (ex.: após gerar recorrências). */
    version?: number;
  }
  let { api, refs, version = 0 }: Props = $props();

  let loading = $state(true);
  let error = $state<string | null>(null);
  let items = $state<Transaction[]>([]);
  let confirming = $state<string | null>(null);
  let valueText = $state('');
  let rowError = $state<string | null>(null);
  let msg = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      const m = currentMonth();
      const [a, b] = await Promise.all([
        api.transactions.list({ month: m }),
        api.transactions.list({ month: shiftMonth(m, 1) }),
      ]);
      items = [...a, ...b]
        .filter((t) => t.status === 'pending' && (t.type === 'expense' || t.type === 'income'))
        .sort((x, y) => x.date.localeCompare(y.date));
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void version;
    untrack(() => void load());
  });

  function start(t: Transaction) {
    confirming = t.id;
    valueText = centsToInput(t.amountCents);
    rowError = null;
  }

  async function confirmValue(e: SubmitEvent, t: Transaction) {
    e.preventDefault();
    const amountCents = parseMoney(valueText);
    if (!amountCents || amountCents <= 0) return void (rowError = 'Informe o valor real.');
    try {
      await api.transactions.confirm(t.id, { amountCents });
      msg = `${t.description} confirmado em ${formatBRL(amountCents)}.`;
      confirming = null;
      await load();
    } catch (err) {
      rowError = errorMessage(err);
    }
  }
  const origin = (t: Transaction) =>
    t.cardId ? nameOf(refs.cards, t.cardId) : nameOf(refs.accounts, t.accountId);
</script>

<article class="card section" aria-labelledby="pending-title">
  <div class="section-heading">
    <div><h2 id="pending-title">Pendentes estimados</h2><p>Lançamentos previstos aguardando o valor real.</p></div>
  </div>
  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}
  <Status {loading} {error} empty={items.length === 0} emptyText="Nenhum pendente neste e no próximo mês." onretry={load} />
  {#if !loading && !error && items.length > 0}
    <ul class="account-list">
      {#each items as t (t.id)}
        <li class="account-row stack">
          <div class="spread">
            <span class="with-logo">
              <Logo name={origin(t)} size={38} />
              <span>
                <strong>{t.description}</strong>
                <span class="muted small">{formatDate(t.date)} · {origin(t)}</span>
              </span>
            </span>
            <span>estimado {formatBRL(t.amountCents)}</span>
          </div>
          {#if confirming === t.id}
            <form class="inline-form" onsubmit={(e) => confirmValue(e, t)}>
              <label class="field">
                <span>Valor real de {t.description} (R$)</span>
                <input inputmode="decimal" bind:value={valueText} required />
              </label>
              <button type="submit" class="button primary small">Confirmar</button>
              <button type="button" class="button small" onclick={() => (confirming = null)}>Cancelar</button>
              {#if rowError}<p class="error-text" role="alert">{rowError}</p>{/if}
            </form>
          {:else}
            <div class="actions">
              <button type="button" class="button small" onclick={() => start(t)}>Confirmar valor</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</article>
