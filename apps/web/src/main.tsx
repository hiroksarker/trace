import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/ibm-plex-mono/400.css';
import './styles.css';
import './theme.css';
import './design.css';
import './settings.css';
import './links.css';
import './refresh.css';
import './parity.css';
import './backlog.css';
import './releases.css';
import './testdesign.css';
import './aiquality.css';
import './workflow.css';
import './foryou.css';
import './notifications.css';
import './summary.css';
import './roadmap.css';
import './docs.css';
import './people.css';
import './sprintreport.css';
import './plan.css';
import './dark.css';
import './phone.css';
import { loadLanguage } from './i18n';
import { savedTheme, setTheme } from './theme';

setTheme(savedTheme());

// After an update, a tab left open may ask for a page file that no longer exists: load the new version, once.
window.addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('trace.reloaded') ?? 0);
  if (Date.now() - last < 60_000) return;
  // Without a connection there is no new version to load, and reloading would lose the page.
  void fetch('/', { cache: 'no-store' }).then((res) => {
    if (!res.ok) return;
    sessionStorage.setItem('trace.reloaded', String(Date.now()));
    window.location.reload();
  }).catch(() => undefined);
});

// The app's files translate their constants as they load, so the language comes first. Without it, English still works.
await loadLanguage().catch(() => {});
const { App } = await import('./App');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Keeps the app's files on this device, so Trace opens without a connection. Browsers allow it on https and localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').then(async () => {
    const used = performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname).filter((p) => p.startsWith('/assets/'));
    (await navigator.serviceWorker.ready).active?.postMessage(used);
  }).catch(() => undefined);
}

// On plain http there is no service worker, so an open tab gets the pages it hasn't shown yet into the browser's cache.
if (import.meta.env.PROD && !('serviceWorker' in navigator)) {
  setTimeout(async () => {
    const files = await fetch('/files.json').then((res) => (res.ok ? (res.json() as Promise<string[]>) : [])).catch(() => []);
    for (const file of files) await fetch(file).then((res) => res.blob()).catch(() => undefined);
  }, 5000);
}
