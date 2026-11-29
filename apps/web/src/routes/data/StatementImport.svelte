<script lang="ts">
  import type { Api } from '../../lib/api.ts';
  import { guessStatementFormat, readFileText } from '../../lib/files.ts';
  import { errorMessage, formatBRL, formatDate, TYPE_LABEL } from '../../lib/format.ts';
  import type { Refs } from '../../lib/refs.ts';
  import type { StatementImportInput, StatementImportResult } from '../../lib/types.ts';

  interface Props {
    api: Api;
    refs: Refs;
  }
  let { api, refs }: Props = $props();

  let fileName = $state('');
  let content = $state('');
  let target = $state('');
  let categoryId = $state('');
  let invertSign = $state(false);
  let preview = $state<StatementImportResult | null>(null);
  let done = $state<StatementImportResult | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function pick(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    preview = null;
    done = null;
    error = null;
    if (!file) return;
    fileName = file.name;
    try {
      content = await readFileText(file);
    } catch (err) {
      error = errorMessage(err);
    }
  }

  function input(dryRun: boolean): StatementImportInput {
    const [kind, id] = target.split(':');
    const format = guessStatementFormat(fileName);
    return {
      content,
      ...(format ? { format } : {}),
      accountId: kind === 'account' ? id : null,
      cardId: kind === 'card' ? id : null,
      categoryId: categoryId || null,
      invertSign,
      dryRun,
    };
  }

  async function runPreview(e: SubmitEvent) {
    e.preventDefault();
    if (!content) return void (error = 'Escolha um arquivo OFX, QFX ou CSV.');
    if (!target) return void (error = 'Escolha a conta ou o cartão de destino.');
    busy = true;
    error = null;
    done = null;
    try {
      preview = await api.imports.statement(input(true));
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function commit() {
    busy = true;
    error = null;
    try {
      done = await api.imports.statement(input(false));
      preview = null;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<article class="card section" aria-labelledby="stmt-title">
  <div class="section-heading">
    <div><h2 id="stmt-title">Importar extrato</h2><p>Leia arquivos OFX, QFX ou CSV e revise antes de importar.</p></div>
  </div>
  <form class="form" onsubmit={runPreview}>
    <label class="field">
      <span>Arquivo do extrato</span>
      <input type="file" accept=".ofx,.qfx,.csv,text/csv,application/x-ofx" onchange={pick} />
    </label>
    <div class="row">
      <label class="field">
        <span>Destino</span>
        <select bind:value={target}>
          <option value="">Escolha a conta ou o cartão…</option>
          <optgroup label="Contas">
            {#each refs.accounts as a (a.id)}<option value="account:{a.id}">{a.name}</option>{/each}
          </optgroup>
          <optgroup label="Cartões">
            {#each refs.cards as c (c.id)}<option value="card:{c.id}">{c.name}</option>{/each}
          </optgroup>
        </select>
      </label>
      <label class="field">
        <span>Categoria padrão (opcional)</span>
        <select bind:value={categoryId}>
          <option value="">Sem categoria</option>
          {#each refs.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      </label>
    </div>
    <label class="field inline">
      <input type="checkbox" bind:checked={invertSign} />
      <span>Inverter sinais (extratos de cartão que trazem gastos como positivos)</span>
    </label>
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    <div class="actions wrap">
      <button type="submit" class="button" disabled={busy}>Pré-visualizar</button>
    </div>
  </form>

  {#if preview}
    <section class="preview" aria-labelledby="stmt-prev" aria-live="polite">
      <h3 id="stmt-prev">Pré-visualização</h3>
      <p>
        {preview.total} linha(s) lidas · <strong>{preview.toImport} a importar</strong> ·
        {preview.duplicates} duplicado(s) ignorado(s)
      </p>
      {#if preview.errors.length > 0}
        <ul class="error-text small">
          {#each preview.errors as er (er)}<li>{er}</li>{/each}
        </ul>
      {/if}
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">Lançamentos do extrato</caption>
          <thead>
            <tr><th scope="col">Data</th><th scope="col">Descrição</th><th scope="col">Tipo</th><th scope="col">Valor</th><th scope="col">Situação</th></tr>
          </thead>
          <tbody>
            {#each preview.rows as r, i (i)}
              <tr class:dup={r.duplicate}>
                <td>{formatDate(r.date)}</td>
                <td>{r.description}</td>
                <td>{TYPE_LABEL[r.type] ?? r.type}</td>
                <td>{formatBRL(r.amountCents)}</td>
                <td>{r.duplicate ? 'Duplicado' : 'Novo'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="actions wrap">
        <button type="button" class="button primary" onclick={commit} disabled={busy || preview.toImport === 0}>
          Confirmar importação de {preview.toImport}
        </button>
        <button type="button" class="button" onclick={() => (preview = null)}>Cancelar</button>
      </div>
    </section>
  {/if}

  {#if done}
    <p class="ok-text" role="status">
      {done.created} lançamento(s) importado(s); {done.duplicates} duplicado(s) ignorado(s).
    </p>
  {/if}
</article>
