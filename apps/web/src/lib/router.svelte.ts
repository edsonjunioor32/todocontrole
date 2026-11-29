export type RouteName =
  | 'home'
  | 'transactions'
  | 'monthly'
  | 'invoices'
  | 'charts'
  | 'planning'
  | 'reports'
  | 'people'
  | 'telegram'
  | 'registry'
  | 'settings';

export type RouteIcon =
  | 'dashboard'
  | 'transactions'
  | 'planning'
  | 'accounts'
  | 'credit-card'
  | 'reports'
  | 'people'
  | 'more';

/** Ordem e rótulos da navegação do app v1 (navItems), com as áreas novas do v2. */
export const ROUTES: { name: RouteName; label: string; icon: RouteIcon }[] = [
  { name: 'home', label: 'Visão Geral', icon: 'dashboard' },
  { name: 'transactions', label: 'Transações', icon: 'transactions' },
  { name: 'planning', label: 'Planejamento', icon: 'planning' },
  { name: 'registry', label: 'Contas e Cartões', icon: 'accounts' },
  { name: 'invoices', label: 'Faturas', icon: 'credit-card' },
  { name: 'monthly', label: 'Despesas do mês', icon: 'credit-card' },
  { name: 'reports', label: 'Relatórios', icon: 'reports' },
  { name: 'charts', label: 'Gráficos', icon: 'reports' },
  { name: 'people', label: 'Pessoas', icon: 'people' },
  { name: 'telegram', label: 'Telegram', icon: 'people' },
  { name: 'settings', label: 'Configurações', icon: 'more' },
];

function parse(hash: string): RouteName {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? '';
  return (ROUTES.find((r) => r.name === name)?.name ?? 'home') as RouteName;
}

class Router {
  current = $state<RouteName>(typeof location === 'undefined' ? 'home' : parse(location.hash));

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', () => {
        this.current = parse(location.hash);
      });
    }
  }

  go(name: RouteName) {
    location.hash = `#/${name}`;
    this.current = name;
  }
}

export const router = new Router();
