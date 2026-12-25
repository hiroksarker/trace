import { locale, tr } from '../i18n';

/** How a date shows on a page: the reader's own format. Pages store YYYY-MM-DD. */
export const formatDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** A Confluence macro Trace keeps but can't run, named with its settings. */
export const macroLabel = (a: Record<string, any>) => {
  const params = Object.entries(a.params ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ');
  return tr(`Confluence ${a.name} macro${params ? ` (${params})` : ''}`);
};
