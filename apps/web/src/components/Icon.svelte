<script lang="ts" module>
  export type IconName =
    | 'dashboard'
    | 'transactions'
    | 'planning'
    | 'accounts'
    | 'reports'
    | 'openfinance'
    | 'more'
    | 'people'
    | 'pending-alert'
    | 'bill-alert'
    | 'card-alert'
    | 'wallet-vault'
    | 'income-surge'
    | 'expense-burn'
    | 'balance-scale'
    | 'plus'
    | 'sun'
    | 'moon'
    | 'trash'
    | 'edit'
    | 'close'
    | 'check'
    | 'arrow-right'
    | 'menu'
    | 'credit-card'
    | 'income'
    | 'expense'
    | 'transfer';
</script>

<script lang="ts">
  /*
   * Ícones SVG inline do app v1 (dist/app.js → svgIcon), desenhados para o próprio
   * projeto (não vêm de CDN). Mesmo traçado, tamanho e camadas duotone do original.
   */
  interface Props {
    name: IconName;
    size?: number;
  }
  let { name, size = 18 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  aria-hidden="true"
  focusable="false"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  {#if name === 'dashboard'}
    <rect x="3" y="3" width="7.5" height="9.5" rx="2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" /><rect x="13.5" y="3" width="7.5" height="5.5" rx="2" stroke="currentColor" stroke-width="1.8" /><rect x="13.5" y="11.5" width="7.5" height="9.5" rx="2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" /><rect x="3" y="15.5" width="7.5" height="5.5" rx="2" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'transactions'}
    <circle cx="7" cy="18" r="3.5" fill="currentColor" fill-opacity="0.2" /><path d="M7 5v13m0 0-3-3m3 3 3-3" stroke="currentColor" stroke-width="2" /><circle cx="17" cy="6" r="3.5" fill="currentColor" fill-opacity="0.2" /><path d="M17 19V6m0 0 3 3m-3-3-3 3" stroke="currentColor" stroke-width="2" />
  {:else if name === 'planning'}
    <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8" /><circle cx="12" cy="12" r="5" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'accounts'}
    <rect x="2" y="5" width="20" height="14" rx="3" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" /><path d="M2 10h20" stroke="currentColor" stroke-width="1.8" /><rect x="5" y="13" width="4" height="3" rx="1" fill="currentColor" /><circle cx="17" cy="14.5" r="1.5" fill="currentColor" />
  {:else if name === 'reports'}
    <rect x="3" y="13" width="4" height="8" rx="1.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" /><rect x="10" y="8" width="4" height="13" rx="1.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" /><rect x="17" y="4" width="4" height="17" rx="1.5" fill="currentColor" stroke="currentColor" stroke-width="1.8" /><path d="m3 11 7-5 4 3 7-6" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'openfinance'}
    <path d="M13 2 4 14h7l-1 8 10-12h-7l1-8z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" /><circle cx="4.5" cy="4.5" r="1.8" fill="currentColor" /><circle cx="19.5" cy="19.5" r="1.8" fill="currentColor" />
  {:else if name === 'more'}
    <circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'people'}
    <!-- novo (v2), no mesmo estilo duotone -->
    <circle cx="9" cy="8" r="3.5" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" stroke="currentColor" stroke-width="1.8" /><circle cx="17" cy="9" r="2.5" stroke="currentColor" stroke-width="1.8" /><path d="M17.5 14.5a5 5 0 0 1 4 5.5" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'pending-alert'}
    <circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.8" /><path d="M12 7v5l3.5 2" stroke="currentColor" stroke-width="2" /><circle cx="18" cy="6" r="3" fill="#F59E0B" stroke="#131927" stroke-width="2" />
  {:else if name === 'bill-alert'}
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" /><path d="M13.73 21a2 2 0 0 1-3.46 0" stroke="currentColor" stroke-width="2" /><circle cx="18.5" cy="5.5" r="3" fill="#06B6D4" stroke="#131927" stroke-width="2" /><path d="M3 5.5a4 4 0 0 1 2-2M21 5.5a4 4 0 0 0-2-2" stroke="currentColor" stroke-width="1.6" />
  {:else if name === 'card-alert'}
    <rect x="2" y="5" width="20" height="14" rx="3" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" /><path d="M2 10h20" stroke="currentColor" stroke-width="1.8" /><rect x="5" y="13" width="4.5" height="3" rx="1" fill="#F59E0B" /><path d="M16 13h3" stroke="currentColor" stroke-width="2" /><circle cx="18.5" cy="5.5" r="3" fill="#6366F1" stroke="#131927" stroke-width="2" />
  {:else if name === 'wallet-vault'}
    <rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" /><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="2" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><path d="M12 6v1.5M12 16.5V18M6 12h1.5M16.5 12H18" stroke="currentColor" stroke-width="1.8" />
  {:else if name === 'income-surge'}
    <circle cx="12" cy="12" r="9.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" /><path d="m15.5 8.5-7 7M8.5 8.5h7v7" stroke="currentColor" stroke-width="2.2" />
  {:else if name === 'expense-burn'}
    <circle cx="12" cy="12" r="9.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" /><path d="m8.5 8.5 7 7M15.5 8.5v7h-7" stroke="currentColor" stroke-width="2.2" />
  {:else if name === 'balance-scale'}
    <path d="M12 3v18M4 8l8-4 8 4M6 15l-3-6h6l-3 6a3 3 0 0 1-6 0M18 15l-3-6h6l-3 6a3 3 0 0 1-6 0" stroke="currentColor" stroke-width="1.8" /><circle cx="12" cy="20" r="1.8" fill="currentColor" />
  {:else if name === 'plus'}
    <path d="M5 12h14M12 5v14" stroke="currentColor" stroke-width="2.4" />
  {:else if name === 'sun'}
    <circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="2" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" stroke="currentColor" stroke-width="2" />
  {:else if name === 'moon'}
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" stroke="currentColor" stroke-width="2" />
  {:else if name === 'trash'}
    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke="currentColor" stroke-width="2" />
  {:else if name === 'edit'}
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5ZM15 5l4 4" stroke="currentColor" stroke-width="2" />
  {:else if name === 'close'}
    <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" stroke-width="2.2" />
  {:else if name === 'check'}
    <polyline points="20 6 9 17 4 12" stroke="currentColor" stroke-width="2.4" />
  {:else if name === 'arrow-right'}
    <path d="M5 12h14M12 5l7 7-7 7" stroke="currentColor" stroke-width="2" />
  {:else if name === 'menu'}
    <path d="M4 12h16M4 6h16M4 18h16" stroke="currentColor" stroke-width="2" />
  {:else if name === 'credit-card'}
    <rect width="20" height="14" x="2" y="5" rx="2" stroke="currentColor" stroke-width="2" /><path d="M2 10h20" stroke="currentColor" stroke-width="2" />
  {:else if name === 'income'}
    <circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18" /><path d="m15 9-6 6M9 9h6v6" stroke="currentColor" stroke-width="2.2" />
  {:else if name === 'expense'}
    <circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18" /><path d="m9 9 6 6m0-6v6H9" stroke="currentColor" stroke-width="2.2" />
  {:else if name === 'transfer'}
    <path d="M8 4 4 8l4 4M4 8h12a4 4 0 0 1 4 4v1M16 20l4-4-4-4M20 16H8a4 4 0 0 1-4-4v-1" stroke="currentColor" stroke-width="2" />
  {/if}
</svg>
