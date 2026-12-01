<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './components/Icon.svelte';
  import Status from './components/Status.svelte';
  import { router, ROUTES, type RouteName } from './lib/router.svelte.ts';
  import { api, session } from './lib/session.svelte.ts';
  import Charts from './routes/Charts.svelte';
  import Home from './routes/Home.svelte';
  import Invoices from './routes/Invoices.svelte';
  import Login from './routes/Login.svelte';
  import People from './routes/People.svelte';
  import Planning from './routes/Planning.svelte';
  import Registry from './routes/Registry.svelte';
  import Reports from './routes/Reports.svelte';
  import Settings from './routes/Settings.svelte';
  import Transactions from './routes/Transactions.svelte';
  import Telegram from './routes/Telegram.svelte';

  let main: HTMLElement | undefined = $state();
  let menuToggle: HTMLButtonElement | undefined = $state();
  let moreToggle: HTMLButtonElement | undefined = $state();
  let moreItems: HTMLButtonElement[] = $state([]);
  let sidebarOpen = $state(false);
  let moreOpen = $state(false);

  const primary = ROUTES.slice(0, 5);
  const extra = ROUTES.slice(5);
  const extraActive = $derived(extra.some((r) => r.name === router.current));

  $effect(() => {
    void router.current;
    main?.focus();
  });

  function go(name: RouteName) {
    sidebarOpen = false;
    closeMore();
    router.go(name);
  }

  async function focusMoreItem() {
    await tick();
    moreItems[0]?.focus();
  }

  async function restoreMoreFocus() {
    await tick();
    moreToggle?.focus();
  }

  async function closeSidebar() {
    sidebarOpen = false;
    await tick();
    menuToggle?.focus();
  }

  function toggleMore() {
    if (moreOpen) {
      closeMore();
      return;
    }

    moreOpen = true;
    void focusMoreItem();
  }

  function closeMore() {
    if (!moreOpen) return;
    moreOpen = false;
    void restoreMoreFocus();
  }

  function handleShellKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (moreOpen) closeMore();
      if (sidebarOpen) closeSidebar();
    }
  }
</script>

<svelte:window onkeydown={handleShellKeydown} />

{#if !session.loggedIn}
  <Login {api} onlogin={() => router.go('home')} />
{:else}
  <button type="button" class="skip" onclick={() => main?.focus()}>Pular para o conteúdo</button>
    <button
    type="button"
    class="icon-button menu-button"
    aria-label={sidebarOpen ? 'Fechar menu lateral' : 'Abrir menu lateral'}
    aria-expanded={sidebarOpen}
    aria-controls="sidebar"
    onclick={() => (sidebarOpen = !sidebarOpen)}
      bind:this={menuToggle}
  >
    <Icon name="menu" size={20} />
  </button>
  <div class="app-shell">
    <aside class="sidebar" class:open={sidebarOpen} id="sidebar">
      <div class="brand">
        <div class="brand-mark"><Icon name="plus" size={20} /></div>
        <div class="brand-info">
          <div class="brand-name">Todo Controle</div>
          <div class="brand-badge">Fintech Pro</div>
        </div>
      </div>
      <nav class="side-nav-group" aria-label="Principal">
        <p class="side-label">Navegação</p>
        {#each ROUTES as r (r.name)}
          <a
            class="nav-item"
            class:active={router.current === r.name}
            href={`#/${r.name}`}
            aria-current={router.current === r.name ? 'page' : undefined}
            onclick={closeSidebar}
          >
            <span class="nav-icon"><Icon name={r.icon} size={18} /></span>
            <span>{r.label}</span>
          </a>
        {/each}
      </nav>
      <div class="sidebar-footer">
        <div class="privacy-badge">
          <span class="privacy-dot"></span>
          <span>Armazenamento local seguro</span>
        </div>
        <div class="user-snippet">
          <div class="user-avatar">TC</div>
          <div class="user-meta">
            <strong>Minha Carteira</strong>
            <span>v3.2 · Local-first</span>
          </div>
        </div>
      </div>
    </aside>
    <main class="main" id="conteudo" tabindex="-1" bind:this={main}>
      {#key router.current}
        {#if router.current === 'home'}<Home />
        {:else if router.current === 'transactions'}<Transactions />
        {:else if router.current === 'monthly'}
          {#await import('./routes/MonthlyExpenses.svelte')}
            <Status loading={true} error={null} />
          {:then m}
            <m.default />
          {:catch}
            <Status
              loading={false}
              error="Não foi possível abrir Despesas do mês. Recarregue a página para tentar novamente."
              onretry={() => window.location.reload()}
            />
          {/await}
        {:else if router.current === 'invoices'}<Invoices />
        {:else if router.current === 'charts'}<Charts />
        {:else if router.current === 'planning'}<Planning />
        {:else if router.current === 'reports'}<Reports />
        {:else if router.current === 'people'}<People />
        {:else if router.current === 'telegram'}<Telegram />
        {:else if router.current === 'registry'}<Registry />
        {:else}<Settings />
        {/if}
      {/key}
    </main>
  </div>

  {#if sidebarOpen}
    <button
      type="button"
      class="mobile-more-backdrop sidebar-backdrop"
      style:z-index="25"
      aria-label="Fechar menu lateral"
      onclick={closeSidebar}
    ></button>
  {/if}

  {#if moreOpen}
    <button
      type="button"
      class="mobile-more-backdrop"
      aria-label="Fechar menu de outras áreas"
      onclick={closeMore}
    ></button>
  {/if}
  <div
    class="mobile-more-menu"
    class:open={moreOpen}
    id="mobile-more"
    hidden={!moreOpen}
    role="dialog"
    tabindex="-1"
    aria-label="Outras áreas"
    onkeydown={(event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMore();
      }
    }}
  >
    <div class="mobile-more-heading">
      <strong>Outras áreas</strong><span>Acesso completo do aplicativo</span>
    </div>
    <div class="mobile-more-grid">
      {#each extra as r, index (r.name)}
        <button
          type="button"
          class="mobile-more-item"
          bind:this={moreItems[index]}
          class:active={router.current === r.name}
          aria-current={router.current === r.name ? 'page' : undefined}
          onclick={() => go(r.name)}
        >
          <span class="nav-icon"><Icon name={r.icon} size={20} /></span>
          <span>{r.label}</span>
        </button>
      {/each}
    </div>
  </div>
  <nav class="mobile-nav" aria-label="Navegação inferior">
    {#each primary as r (r.name)}
      <button
        type="button"
        class:active={router.current === r.name}
        aria-current={router.current === r.name ? 'page' : undefined}
        aria-label={r.label}
        onclick={() => go(r.name)}
      >
        <span class="nav-icon"><Icon name={r.icon} size={20} /></span>
        <span aria-hidden="true">{r.label.split(' ')[0]}</span>
      </button>
    {/each}
    <button
      type="button"
      class="mobile-more-toggle"
      class:active={extraActive}
      aria-expanded={moreOpen}
      aria-controls="mobile-more"
      aria-label={moreOpen ? 'Fechar outras áreas' : 'Abrir outras áreas'}
      bind:this={moreToggle}
      onclick={toggleMore}
    >
      <span class="nav-icon"><Icon name="more" size={20} /></span>
      <span>Mais</span>
    </button>
  </nav>
{/if}
