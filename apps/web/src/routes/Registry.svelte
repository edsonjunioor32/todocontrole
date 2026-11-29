<script lang="ts">
  import Topbar from '../components/Topbar.svelte';
  import { untrack } from 'svelte';
  import { parseMoney } from '@todocontrole/core';
  import AliasEditor from '../components/AliasEditor.svelte';
  import Icon from '../components/Icon.svelte';
  import Logo from '../components/Logo.svelte';
  import Status from '../components/Status.svelte';
  import { api } from '../lib/session.svelte.ts';
  import { ACCOUNT_TYPE_LABEL, centsToInput, errorMessage, formatBRL } from '../lib/format.ts';
  import { loadRefs, nameOf, type Refs } from '../lib/refs.ts';
  import type { Account, Alias, Card, Category, Person } from '../lib/types.ts';

  type Tab = 'accounts' | 'cards' | 'categories' | 'people';
  const TABS: { id: Tab; label: string }[] = [
    { id: 'accounts', label: 'Contas' },
    { id: 'cards', label: 'Cartões' },
    { id: 'categories', label: 'Categorias' },
    { id: 'people', label: 'Pessoas' },
  ];
  let tab = $state<Tab>('accounts');
  let refs = $state<Refs | null>(null);
  let aliases = $state<Alias[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let formError = $state<string | null>(null);
  let msg = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      const [r, a] = await Promise.all([loadRefs(api), api.aliases.list()]);
      refs = r;
      aliases = a;
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    untrack(() => void load());
  });

  // ---- formulários (id vazio = novo) ----
  let acc = $state({ id: '', name: '', type: 'checking' as Account['type'], opening: '0,00' });
  let card = $state({ id: '', name: '', brand: '', limit: '0,00', closingDay: 1, dueDay: 10, paymentAccountId: '' });
  let cat = $state({ id: '', name: '', kind: 'expense' as Category['kind'], parentId: '' });
  let person = $state({ id: '', name: '', pixKey: '', defaultCardId: '' });

  function resetForms() {
    acc = { id: '', name: '', type: 'checking', opening: '0,00' };
    card = { id: '', name: '', brand: '', limit: '0,00', closingDay: 1, dueDay: 10, paymentAccountId: '' };
    cat = { id: '', name: '', kind: 'expense', parentId: '' };
    person = { id: '', name: '', pixKey: '', defaultCardId: '' };
    formError = null;
  }

  async function save(label: string, fn: () => Promise<unknown>) {
    formError = null;
    msg = null;
    try {
      await fn();
      msg = label;
      resetForms();
      await load();
    } catch (err) {
      formError = errorMessage(err);
    }
  }

  function saveAccount(e: SubmitEvent) {
    e.preventDefault();
    const cents = parseMoney(acc.opening || '0');
    if (cents === null) return void (formError = 'Saldo inicial inválido');
    const input = { name: acc.name.trim(), type: acc.type, openingBalanceCents: cents, archived: false };
    void save('Conta salva.', () =>
      acc.id ? api.accounts.update(acc.id, input) : api.accounts.create(input),
    );
  }
  function editAccount(a: Account) {
    acc = { id: a.id, name: a.name, type: a.type, opening: centsToInput(a.openingBalanceCents) };
  }

  function saveCard(e: SubmitEvent) {
    e.preventDefault();
    const limit = parseMoney(card.limit || '0');
    if (limit === null || limit < 0) return void (formError = 'Limite inválido');
    const input = {
      name: card.name.trim(),
      limitCents: limit,
      closingDay: Number(card.closingDay),
      dueDay: Number(card.dueDay),
      paymentAccountId: card.paymentAccountId || null,
      archived: false,
      ...(card.brand.trim() ? { brand: card.brand.trim() } : {}),
    };
    void save('Cartão salvo.', () =>
      card.id ? api.cards.update(card.id, input) : api.cards.create(input),
    );
  }
  function editCard(c: Card) {
    card = {
      id: c.id,
      name: c.name,
      brand: c.brand ?? '',
      limit: centsToInput(c.limitCents),
      closingDay: c.closingDay,
      dueDay: c.dueDay,
      paymentAccountId: c.paymentAccountId ?? '',
    };
  }

  function saveCategory(e: SubmitEvent) {
    e.preventDefault();
    const input = { name: cat.name.trim(), kind: cat.kind, parentId: cat.parentId || null, budgetAlerts: true };
    void save('Categoria salva.', () =>
      cat.id ? api.categories.update(cat.id, input) : api.categories.create(input),
    );
  }
  function editCategory(c: Category) {
    cat = { id: c.id, name: c.name, kind: c.kind, parentId: c.parentId ?? '' };
  }

  function savePerson(e: SubmitEvent) {
    e.preventDefault();
    const input = {
      name: person.name.trim(),
      pixKey: person.pixKey.trim() || null,
      defaultCardId: person.defaultCardId || null,
    };
    void save('Pessoa salva.', () =>
      person.id ? api.people.update(person.id, input) : api.people.create(input),
    );
  }
  function editPerson(p: Person) {
    person = { id: p.id, name: p.name, pixKey: p.pixKey ?? '', defaultCardId: p.defaultCardId ?? '' };
  }

  function remove(label: string, fn: () => Promise<void>) {
    if (!confirm(`Excluir ${label}?`)) return;
    void save('Excluído.', fn);
  }

  const parents = $derived(refs?.categories.filter((c) => !c.parentId && c.kind === cat.kind) ?? []);
</script>

<section class="page" aria-labelledby="reg-title">
  <Topbar id="reg-title" title="Contas e Cartões" subtitle="Separe e controle seus saldos, cartões, categorias e apelidos">
    {#if tab === 'people'}
      <button type="button" class="button primary" onclick={resetForms}>
        <Icon name="plus" size={16} />
        <span>Nova pessoa</span>
      </button>
    {/if}
  </Topbar>
  <div class="content">

  <div class="tabs" role="tablist" aria-label="Tipo de cadastro">
    {#each TABS as t (t.id)}
      <button
        type="button"
        role="tab"
        class="tab"
        aria-selected={tab === t.id}
        onclick={() => {
          tab = t.id;
          resetForms();
        }}>{t.label}</button
      >
    {/each}
  </div>

  <Status {loading} {error} onretry={load} />
  {#if msg}<p class="ok-text" role="status">{msg}</p>{/if}

  {#if !loading && !error && refs}
    {@const r = refs}
    <div role="tabpanel">
      {#if tab === 'accounts'}
        <div class="grid two-column" style="margin-bottom:24px">
          <section class="card section">
            <div class="section-heading">
              <div><h2>Instituições e Carteiras</h2><p>{r.accounts.length} contas monitoradas</p></div>
              <span class="summary-card-badge" aria-hidden="true"><Logo name="Conta" color="var(--teal)" /></span>
            </div>
            <form class="form" onsubmit={saveAccount}>
              <label class="field"><span>{acc.id ? 'Nome da conta' : 'Nova conta'}</span><input bind:value={acc.name} placeholder="Ex.: Banco principal" required maxlength="80" /></label>
              <div class="row">
                <label class="field"><span>Tipo</span><select bind:value={acc.type}>{#each Object.entries(ACCOUNT_TYPE_LABEL) as [v, l] (v)}<option value={v}>{l}</option>{/each}</select></label>
                <label class="field"><span>Saldo inicial (R$)</span><input inputmode="decimal" bind:value={acc.opening} /></label>
              </div>
              {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
              <div class="section-actions">
                {#if acc.id}<button type="button" class="button small outline" onclick={resetForms}>Cancelar</button>{/if}
                <button type="submit" class="button primary small">{acc.id ? 'Salvar alterações' : 'Nova Conta'}</button>
              </div>
            </form>
          </section>
          <section class="card section">
            <div class="section-heading"><div><h2>Contas cadastradas</h2><p>Saldos e instituições vinculadas</p></div></div>
            <div class="account-list">
              {#if r.accounts.length === 0}<div class="empty">Nenhuma conta cadastrada.</div>{/if}
              {#each r.accounts as a (a.id)}
                <div class="account-row registry-account-row">
                  <div class="registry-account-head">
                    <div class="account-main"><Logo name={a.name} color={a.color} /><div><strong>{a.name}</strong><span>{ACCOUNT_TYPE_LABEL[a.type]} · inicial {formatBRL(a.openingBalanceCents)}</span></div></div>
                    <div class="row-value registry-account-value"><strong>{formatBRL(a.openingBalanceCents)}</strong><span>saldo inicial</span></div>
                  </div>
                  <div class="registry-account-meta">
                    <span>{ACCOUNT_TYPE_LABEL[a.type]} · conta cadastrada</span>
                    <div class="actions wrap">
                      <button type="button" class="button ghost small" onclick={() => editAccount(a)}>Editar</button>
                      <button type="button" class="button ghost small danger" onclick={() => remove(a.name, () => api.accounts.remove(a.id))}>Excluir</button>
                    </div>
                  </div>
                  <div class="registry-account-aliases"><AliasEditor {api} {aliases} entityType="account" entityId={a.id} onchange={load} /></div>
                </div>
              {/each}
            </div>
          </section>
        </div>
      {:else if tab === 'cards'}
        <div class="grid two-column" style="margin-bottom:24px">
          <section class="card section">
            <div class="section-heading"><div><h2>{card.id ? 'Editar cartão' : 'Novo cartão'}</h2><p>Faturas e datas de corte</p></div></div>
            <form class="form" onsubmit={saveCard}>
            <div class="row">
              <label class="field"><span>Nome</span><input bind:value={card.name} required maxlength="80" /></label>
              <label class="field"><span>Bandeira</span><input bind:value={card.brand} maxlength="40" /></label>
            </div>
            <div class="row">
              <label class="field"><span>Fechamento (dia)</span><input type="number" min="1" max="31" bind:value={card.closingDay} required /></label>
              <label class="field"><span>Vencimento (dia)</span><input type="number" min="1" max="31" bind:value={card.dueDay} required /></label>
            </div>
            <div class="row">
              <label class="field"><span>Limite (R$)</span><input inputmode="decimal" bind:value={card.limit} /></label>
              <label class="field">
                <span>Conta de pagamento</span>
                <select bind:value={card.paymentAccountId}>
                  <option value="">Nenhuma</option>
                  {#each r.accounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
                </select>
              </label>
            </div>
            {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
            <div class="section-actions">
              {#if card.id}<button type="button" class="button ghost" onclick={resetForms}>Cancelar</button>{/if}
              <button type="submit" class="button primary small">Salvar cartão</button>
            </div>
            </form>
          </section>
          <section class="card section">
            <div class="section-heading">
              <div><h2>Cartões de Crédito</h2><p>Limite, fatura e datas importantes</p></div>
              <div class="section-actions">
                <a class="button small outline" href="#/invoices">Ver faturas</a>
                <button type="button" class="button primary small" onclick={resetForms}><Icon name="plus" size={14} /> Novo cartão</button>
              </div>
            </div>
            <div class="card-list">
            {#if r.cards.length === 0}<div class="empty">Nenhum cartão cadastrado.</div>{/if}
            {#each r.cards as c (c.id)}
              <div class="card-row credit-card-row">
                <div class="credit-card-head">
                  <div class="card-main"><Logo name={c.name} color={c.color} brand={c.brand} /><div><strong>{c.name}</strong><span>{c.brand || 'Cartão'} · Fecha dia {c.closingDay} · Vence dia {c.dueDay}</span></div></div>
                  <div class="row-value credit-card-limit"><strong>{formatBRL(c.limitCents)}</strong><span>limite total</span></div>
                </div>
                <div class="progress indigo credit-card-progress" aria-label="Limite utilizado"><span style="width:0%"></span></div>
                <div class="credit-card-meta">
                  <span>Conta de pagamento: {c.paymentAccountId ? nameOf(r.accounts, c.paymentAccountId) : 'não definida'}</span>
                  <div class="actions wrap"><button type="button" class="button ghost small" onclick={() => editCard(c)}>Editar</button><button type="button" class="button ghost small danger" onclick={() => remove(c.name, () => api.cards.remove(c.id))}>Excluir</button></div>
                </div>
                <div class="credit-card-aliases"><AliasEditor {api} {aliases} entityType="card" entityId={c.id} onchange={load} /></div>
              </div>
            {/each}
            </div>
          </section>
        </div>
      {:else if tab === 'categories'}
        <div class="grid two-column" style="margin-bottom:24px">
          <section class="card section">
            <div class="section-heading"><div><h2>{cat.id ? 'Editar categoria' : 'Nova categoria'}</h2><p>Organize categorias e subcategorias</p></div></div>
            <form class="form" onsubmit={saveCategory}>
            <label class="field"><span>Nome</span><input bind:value={cat.name} required maxlength="80" /></label>
            <div class="row">
              <label class="field">
                <span>Tipo</span>
                <select bind:value={cat.kind}>
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                </select>
              </label>
              <label class="field">
                <span>Subcategoria de</span>
                <select bind:value={cat.parentId}>
                  <option value="">Nenhuma (principal)</option>
                  {#each parents.filter((p) => p.id !== cat.id) as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
                </select>
              </label>
            </div>
            {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
            <div class="section-actions">
              {#if cat.id}<button type="button" class="button ghost" onclick={resetForms}>Cancelar</button>{/if}
              <button type="submit" class="button primary small">Salvar categoria</button>
            </div>
            </form>
          </section>
          <section class="card section">
            <div class="section-heading"><div><h2>Categorias e subcategorias</h2><p>Estrutura usada nos relatórios</p></div></div>
          <div class="category-tree">
          {#if r.categories.length === 0}<div class="empty">Nenhuma categoria cadastrada.</div>{/if}
            {#each r.categories.filter((c) => !c.parentId) as c (c.id)}
              <div class="category-tree-item">
                <div class="category-row"><strong>{c.name}</strong><span class="category-count">{c.kind === 'income' ? 'Receita' : 'Despesa'}</span><span class="actions"><button type="button" class="button ghost small" onclick={() => editCategory(c)}>Editar</button><button type="button" class="button ghost small danger" onclick={() => remove(c.name, () => api.categories.remove(c.id))}>Excluir</button></span></div>
                <AliasEditor {api} {aliases} entityType="category" entityId={c.id} onchange={load} />
                {#each r.categories.filter((s) => s.parentId === c.id) as s (s.id)}
                  <div class="category-row category-child"><span>› {s.name}</span><span class="category-count">Subcategoria</span><span class="actions"><button type="button" class="button ghost small" onclick={() => editCategory(s)}>Editar</button><button type="button" class="button ghost small danger" onclick={() => remove(s.name, () => api.categories.remove(s.id))}>Excluir</button></span></div>
                {/each}
              </div>
            {/each}
          </div>
          </section>
        </div>
      {:else}
        <div class="grid two-column" style="margin-bottom:24px">
          <section class="card section">
            <div class="section-heading"><div><h2>{person.id ? 'Editar pessoa' : 'Nova pessoa'}</h2><p>Organize divisões e cobranças</p></div></div>
            <form class="form" onsubmit={savePerson}>
            <label class="field"><span>Nome</span><input bind:value={person.name} required maxlength="80" /></label>
            <div class="row">
              <label class="field"><span>Chave Pix</span><input bind:value={person.pixKey} maxlength="140" /></label>
              <label class="field">
                <span>Cartão padrão</span>
                <select bind:value={person.defaultCardId}>
                  <option value="">Nenhum</option>
                  {#each r.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
                </select>
              </label>
            </div>
            {#if formError}<p class="error-text" role="alert">{formError}</p>{/if}
            <div class="section-actions">
              {#if person.id}<button type="button" class="button ghost" onclick={resetForms}>Cancelar</button>{/if}
              <button type="submit" class="button primary small">Salvar pessoa</button>
            </div>
            </form>
          </section>
          <section class="card section">
            <div class="section-heading"><div><h2>Pessoas</h2><p>Participantes das despesas compartilhadas</p></div></div>
          <div class="account-list people-list">
            {#each r.people as p (p.id)}
              <div class="account-row person-row">
                <div class="person-row-main">
                  <div class="account-main"><Logo name={p.name} color="var(--indigo)" /><div><strong>{p.isSelf ? `${p.name} (eu)` : p.name}</strong><span>{p.pixKey ? `Pix ${p.pixKey}` : 'sem Pix'}{p.defaultCardId ? ` · ${nameOf(r.cards, p.defaultCardId)}` : ''}</span></div></div>
                  <div class="actions wrap">
                    <button type="button" class="button ghost small" onclick={() => editPerson(p)}>Editar</button>
                    {#if !p.isSelf}
                      <button type="button" class="button ghost small danger" onclick={() => remove(p.name, () => api.people.remove(p.id))}>Excluir</button>
                    {/if}
                  </div>
                </div>
                <div class="person-row-aliases"><AliasEditor {api} {aliases} entityType="person" entityId={p.id} onchange={load} /></div>
              </div>
            {/each}
          </div>
          </section>
        </div>
      {/if}
    </div>
  {/if}
  </div>
</section>
