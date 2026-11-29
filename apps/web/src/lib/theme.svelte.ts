/** Tema claro/escuro com a mesma chave e o mesmo atributo do app v1 (`data-theme` no <html>). */
export type Theme = 'light' | 'dark';
const KEY = 'todo-controle-theme';

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* armazenamento indisponível */
  }
  if (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

export function applyTheme(t: Theme) {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', t);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', t === 'light' ? '#F8FAFC' : '#090D16');
}

class ThemeState {
  current = $state<Theme>(typeof window === 'undefined' ? 'dark' : initial());

  toggle() {
    this.current = this.current === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(KEY, this.current);
    } catch {
      /* ignora */
    }
    applyTheme(this.current);
  }
}

export const theme = new ThemeState();
