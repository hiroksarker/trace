import { mark } from './i18n';

export const THEMES = [
  { id: 'light', label: mark('Light') },
  { id: 'dark', label: mark('Dark') },
  { id: 'auto', label: mark('Device') },
] as const;
export type Theme = (typeof THEMES)[number]['id'];

/** Light until someone chooses, so an update doesn't change how Trace looks for anyone. */
export function savedTheme(): Theme {
  const t = localStorage.getItem('trace.theme');
  return THEMES.some((x) => x.id === t) ? (t as Theme) : 'light';
}

export function setTheme(theme: Theme) {
  localStorage.setItem('trace.theme', theme);
  document.documentElement.dataset.theme = theme;
}
