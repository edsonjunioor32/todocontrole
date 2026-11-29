export type RouteName =
  | 'home'
  | 'transactions'
  | 'invoices'
  | 'planning'
  | 'reports'
  | 'people'
  | 'registry'
  | 'settings';

export const ROUTES: { name: RouteName; label: string }[] = [
  { name: 'home', label: 'Início' },
  { name: 'transactions', label: 'Lançamentos' },
  { name: 'invoices', label: 'Faturas' },
  { name: 'planning', label: 'Planejamento' },
  { name: 'reports', label: 'Relatórios' },
  { name: 'people', label: 'Pessoas' },
  { name: 'registry', label: 'Cadastros' },
  { name: 'settings', label: 'Ajustes' },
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
