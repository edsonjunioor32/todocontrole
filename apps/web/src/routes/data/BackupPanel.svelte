<script lang="ts">
  import ConfirmTyping from '../../components/ConfirmTyping.svelte';
  import { REPLACE_CONFIRMATION, type Api } from '../../lib/api.ts';
  import { readFileText, saveBlob } from '../../lib/files.ts';
  import { errorMessage, today } from '../../lib/format.ts';
  import type { LegacyImportResult } from '../../lib/types.ts';

  interface Props {
    api: Api;
  }
  let { api }: Props = $props();

  const COUNT_LABEL: Record<string, string> = {
    accounts: 'Contas',
    cards: 'Cartões',
    categories: 'Categorias',
    budgets: 'Orçamentos',
    goals: 'Metas',
    recurrences: 'Recorrências',
    transactions: 'Lançamentos',
    thirdParty: 'Lançamentos de terceiros',
  };

  let busy = $state(false);
  let error = $state<string | null>(null);
  let msg = $state<string | null>(null);

  // backup
  let backup = $state<unknown>(null);
  let mode = $state<'merge' | 'replace'>('merge');
  let typed = $state('');
  const canRestore = $derived(
    backup !== null && (mode === 'merge' || typed.trim() === REPLACE_CONFIRMATION),
  );

  // app antigo
  let legacy = $state<unknown>(null);
  let legacyReport = $state<LegacyImportResult | null>(null);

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

  const exportJson = () =>
    run(async () => saveBlob(await api.exports.json(), `todocontrole-backup-${today()}.json`));
  const exportCsv = () =>
    run(async () => saveBlob(await api.exports.csv(), `lancamentos-${today()}.csv`));

  async function readJson(e: Event): Promise<unknown> {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return null;
    try {
      return JSON.parse(await readFileText(file)) as unknown;
    } catch {
      error = 'Arquivo JSON inválido.';
      return null;
    }
  }

  async function pickBackup(e: Event) {
    error = null;
    backup = await readJson(e);
  }

  const restore = (e: SubmitEvent) => {
    e.preventDefault();
    if (!canRestore) return;
    return run(async () => {
      const r = await api.imports.backup(
        backup,
        mode,
        mode === 'replace' ? REPLACE_CONFIRMATION : undefined,
      );
      const n = Object.values(r.inserted).reduce((a, v) => a + v, 0);
      msg = `Backup restaurado (${mode === 'replace' ? 'substituição' : 'mesclagem'}): ${n} registro(s).`;
      typed = '';
    });
  };

  async function pickLegacy(e: Event) {
    error = null;
    legacyReport = null;
    legacy = await readJson(e);
    if (legacy) await run(async () => void (legacyReport = await api.imports.legacy(legacy, true)));
  }

  const importLegacy = () =>
    run(async () => {
      const r = await api.imports.legacy(legacy, false);
      legacyReport = null;
      legacy = null;
      msg = `Dados do app antigo importados (${r.report.counts.transactions ?? 0} lançamento(s)).`;
    });
</script>

{#if error}<p class="error-text" role="alert">{error}</p>{/if}
{#if msg}<p class="ok-text" role="status">{msg}</p>{/if}

<article class="card section" aria-labelledby="exp-title">
  <div class="section-heading">
    <div><h2 id="exp-title">Backup e portabilidade</h2><p>Seus dados permanecem sob seu controle.</p></div>
  </div>
  <p class="muted">Exporte o backup completo em JSON ou os lançamentos em CSV para abrir no Excel.</p>
  <div class="actions wrap">
    <button type="button" class="button" onclick={exportJson} disabled={busy}>Baixar backup JSON</button>
    <button type="button" class="button" onclick={exportCsv} disabled={busy}>Baixar lançamentos CSV</button>
  </div>
</article>

<article class="card section" aria-labelledby="bkp-title">
  <div class="section-heading">
    <div><h2 id="bkp-title">Restaurar backup</h2><p>Mescle ou substitua os dados deste ambiente.</p></div>
  </div>
  <form class="form" onsubmit={restore}>
    <label class="field">
      <span>Arquivo de backup (.json)</span>
      <input type="file" accept=".json,application/json" onchange={pickBackup} />
    </label>
    <fieldset class="seg">
      <legend>Modo</legend>
      <label class="seg-item">
        <input type="radio" name="bkp-mode" value="merge" bind:group={mode} />
        <span>Mesclar com os dados atuais</span>
      </label>
      <label class="seg-item">
        <input type="radio" name="bkp-mode" value="replace" bind:group={mode} />
        <span>Substituir tudo</span>
      </label>
    </fieldset>
    {#if mode === 'replace'}
      <p class="error-text">Substituir apaga os dados atuais antes de restaurar.</p>
      <ConfirmTyping phrase={REPLACE_CONFIRMATION} bind:value={typed} />
    {/if}
    <button type="submit" class="button {mode === 'replace' ? 'danger' : 'primary'}" disabled={!canRestore || busy}>
      Restaurar backup
    </button>
  </form>
</article>

<article class="card section" aria-labelledby="leg-title">
  <div class="section-heading">
    <div><h2 id="leg-title">Importar do app antigo</h2><p>Revise o conteúdo antes de gravar.</p></div>
  </div>
  <p class="muted">Escolha o JSON exportado pelo app antigo; mostramos um relatório antes de gravar.</p>
  <label class="field">
    <span>Arquivo do app antigo (.json)</span>
    <input type="file" accept=".json,application/json" onchange={pickLegacy} />
  </label>
  {#if legacyReport}
    <section class="preview" aria-live="polite" aria-labelledby="leg-prev">
      <h3 id="leg-prev">Relatório da simulação</h3>
      <ul class="plain">
        {#each Object.entries(legacyReport.report.counts) as [k, v] (k)}
          <li><span>{COUNT_LABEL[k] ?? k}</span><strong>{v}</strong></li>
        {/each}
        <li><span>Ignorados</span><strong>{legacyReport.report.skipped}</strong></li>
      </ul>
      {#if legacyReport.report.warnings.length > 0}
        <details>
          <summary>{legacyReport.report.warnings.length} aviso(s)</summary>
          <ul class="small">
            {#each legacyReport.report.warnings as w, i (i)}<li>{w}</li>{/each}
          </ul>
        </details>
      {/if}
      <div class="actions wrap">
        <button type="button" class="button primary" onclick={importLegacy} disabled={busy}>Confirmar importação</button>
        <button type="button" class="button" onclick={() => (legacyReport = null)}>Cancelar</button>
      </div>
    </section>
  {/if}
</article>
