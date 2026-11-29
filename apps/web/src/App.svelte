<script lang="ts">
  import { router, ROUTES } from './lib/router.svelte.ts';
  import { api, session } from './lib/session.svelte.ts';
  import Home from './routes/Home.svelte';
  import Invoices from './routes/Invoices.svelte';
  import Login from './routes/Login.svelte';
  import People from './routes/People.svelte';
  import Planning from './routes/Planning.svelte';
  import Reports from './routes/Reports.svelte';
  import Registry from './routes/Registry.svelte';
  import Settings from './routes/Settings.svelte';
  import Transactions from './routes/Transactions.svelte';

  let main: HTMLElement | undefined = $state();

  $effect(() => {
    void router.current;
    main?.focus();
  });
</script>

{#if !session.loggedIn}
  <Login {api} onlogin={() => router.go('home')} />
{:else}
  <button type="button" class="skip" onclick={() => main?.focus()}>Pular para o conteúdo</button>
  <div class="shell">
    <nav class="nav" aria-label="Principal">
      <span class="brand"><img src="./icon-192.svg" alt="" width="28" height="28" />Todo Controle</span>
      <ul>
        {#each ROUTES as r (r.name)}
          <li>
            <a href={`#/${r.name}`} aria-current={router.current === r.name ? 'page' : undefined}
              >{r.label}</a
            >
          </li>
        {/each}
      </ul>
    </nav>
    <main id="conteudo" tabindex="-1" bind:this={main}>
      {#key router.current}
        {#if router.current === 'home'}<Home />
        {:else if router.current === 'transactions'}<Transactions />
        {:else if router.current === 'invoices'}<Invoices />
        {:else if router.current === 'planning'}<Planning />
        {:else if router.current === 'reports'}<Reports />
        {:else if router.current === 'people'}<People />
        {:else if router.current === 'registry'}<Registry />
        {:else}<Settings />
        {/if}
      {/key}
    </main>
  </div>
{/if}
