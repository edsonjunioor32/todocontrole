<script lang="ts">
  import type { Api } from '../../lib/api.ts';
  import { guessStatementFormat, readFileText, readPdfText } from '../../lib/files.ts';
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
  let reading = $state(false);
  let error = $state<string | null>(null);

  async function pick(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    preview = null;
    done = null;
    error = null;
    fileName = file.name;
    content = '';
    reading = true;
    try {
      content =
        guessStatementFormat(file.name) === 'ourocard'
          ? await readPdfText(file)
          : await readFileText(file);
      if (!content.trim()) throw new Error('O arquivo não contém texto reconhecível.');
    } catch (err) {
      content = '';
      error = errorMessage(err);
    } finally {
      reading = false;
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
      invertSign: format === 'ourocard' ? false : invertSign,
      dryRun,
    };
  }

  function canCommit(): boolean {
    if (!preview || preview.toImport === 0) return false;
    return !(preview.expectedTotalCents != null && preview.totalMatches === false);
  }

  async function runPreview(e: SubmitEvent) {
    e.preventDefault();
    if (reading) return;
    if (!content.trim()) return void (error = 'Escolha um arquivo OFX, QFX, CSV ou PDF Ourocard.');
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
    if (!canCommit()) {
      error = 'A importação está bloqueada porque a validação da fatura precisa ser revisada.';
      return;
    }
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

<article class="card section" aria-labelledby="stmt-title" aria-busy={busy || reading}>
  <div class="section-heading">
    <div><h2 id="stmt-title">Importar extrato ou fatura</h2><p>Leia OFX, QFX, CSV ou uma fatura PDF Ourocard e revise antes de importar.</p></div>
  </div>
  <form class="form" onsubmit={runPreview}>
    <label class="field">
      <span>Arquivo do extrato ou fatura</span>
      <input type="file" accept=".ofx,.qfx,.csv,.pdf,text/csv,application/x-ofx,application/pdf" onchange={pick} disabled={busy || reading} />
    </label>
    {#if fileName}
      <p class="muted small" aria-live="polite">
        {#if reading}
          Lendo <strong>{fileName}</strong>…
        {:else if content}
          <strong>{fileName}</strong> carregado ({content.length.toLocaleString('pt-BR')} caracteres).
        {:else}
          <strong>{fileName}</strong> não pôde ser lido.
        {/if}
      </p>
    {/if}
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
    {#if guessStatementFormat(fileName) !== 'ourocard'}
      <label class="field inline">
      <input type="checkbox" bind:checked={invertSign} />
      <span>Inverter sinais (extratos de cartão que trazem gastos como positivos)</span>
      </label>
    {:else}
      <p class="muted small">A fatura Ourocard já informa créditos com sinal negativo e compras com sinal positivo. O mês da fatura é detectado pelo vencimento do PDF.</p>
    {/if}
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    <div class="actions wrap">
      <button type="submit" class="button" disabled={busy || reading}>Pré-visualizar</button>
    </div>
  </form>

  {#if preview}
    <section class="preview" aria-labelledby="stmt-prev" aria-live="polite">
      <h3 id="stmt-prev">Pré-visualização</h3>
      <p>
        {preview.total} linha(s) lidas · <strong>{preview.toImport} a importar</strong> ·
        {preview.duplicates} duplicado(s) ignorado(s)
      </p>
      {#if preview.referenceMonth}
        <p class="muted small">
          Fatura de <strong>{preview.referenceMonth}</strong>
          {#if preview.expectedTotalCents !== null && preview.expectedTotalCents !== undefined}
            · total do documento <strong>{formatBRL(preview.expectedTotalCents)}</strong>
            {#if preview.totalVerifiable === false}
              · total não verificável (saldo anterior não encontrado no PDF)
            {:else}
              · calculado <strong>{formatBRL(preview.calculatedTotalCents ?? 0)}</strong>
              · {preview.totalMatches ? 'validação conferida' : `diferença de ${formatBRL((preview.expectedTotalCents ?? 0) - (preview.calculatedTotalCents ?? 0))}`}
            {/if}
          {/if}
          {#if preview.ignoredRows} · {preview.ignoredRows} linha(s) de saldo/pagamento não importada(s){/if}
        </p>
        {#if preview.expectedTotalCents != null && preview.totalMatches === false}
          <p class="error-text small">A importação foi bloqueada porque o total reconhecido não confere com o total do documento.</p>
        {/if}
      {/if}
      {#if preview.errors.length > 0}
        <ul class="error-text small">
          {#each preview.errors as er (er)}<li>{er}</li>{/each}
        </ul>
      {/if}
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">Lançamentos do extrato</caption>
          <thead>
            <tr><th scope="col">Data</th><th scope="col">Descrição</th><th scope="col">Parcela</th><th scope="col">Tipo</th><th scope="col">Valor</th><th scope="col">Situação</th></tr>
          </thead>
          <tbody>
            {#each preview.rows as r, i (i)}
              <tr class:dup={r.duplicate}>
                <td>{formatDate(r.date)}</td>
                <td>{r.description}</td>
                <td>{r.installmentNumber && r.installmentCount ? `${r.installmentNumber}/${r.installmentCount}` : '—'}</td>
                <td>{TYPE_LABEL[r.type] ?? r.type}</td>
                <td>{formatBRL(r.amountCents)}</td>
                <td>{r.duplicate ? 'Duplicado' : 'Novo'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="actions wrap">
        <button type="button" class="button primary" onclick={commit} disabled={busy || !canCommit()}>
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
