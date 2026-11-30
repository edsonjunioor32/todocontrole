import { mount } from 'svelte';
import App from './App.svelte';
import './fonts.ts';
import './app.css';
import { applyTheme, theme } from './lib/theme.svelte.ts';

// Aplica o tema antes de montar (o v1 fazia isso com script inline; aqui fica CSP-friendly).
applyTheme(theme.current);

const target = document.getElementById('app');
if (!target) throw new Error('elemento #app ausente');
mount(App, { target });

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* sem service worker: o app continua funcionando online */
    });
  });
}
