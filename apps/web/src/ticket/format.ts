import { locale, mark } from '../i18n';
/** Working time as Jira counts it: a day is 8 hours and a week 5 days. The server reads and writes it the same way. */
const UNITS = [['w', 5 * 8 * 60], ['d', 8 * 60], ['h', 60], ['m', 1]] as const;

/** 510 minutes as "1d 30m". */
export function duration(minutes: number): string {
  let left = Math.round(minutes);
  const out: string[] = [];
  for (const [unit, size] of UNITS) {
    const n = Math.floor(left / size);
    if (n) out.push(`${n}${unit}`);
    left -= n * size;
  }
  return out.join(' ') || '0m';
}

/** "December 22, 2026 at 10:30 AM", in the reader's own language and time zone. */
export const fullTime = (at: string) =>
  new Date(at).toLocaleString(locale, { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A day such as "2026-12-22" as "Dec 22, 2026", without a time zone moving it. */
export const dayText = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });

export const FILE_TABS = [mark('All'), mark('Images'), mark('Documents'), mark('Videos'), mark('Other')] as const;
export type FileTab = Exclude<(typeof FILE_TABS)[number], 'All'>;

const DOCUMENT = /\.(pdf|docx?|xlsx?|pptx?|csv|tsv|txt|md|rtf|od[tsp]|pages|numbers|key|json|xml|html?|log|ya?ml)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i;
const VIDEO = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;

/** Which tab of the attachments list a file is under. */
export function fileTab(file: { file_name: string; mime: string }): FileTab {
  if (file.mime.startsWith('image/') || IMAGE.test(file.file_name)) return 'Images';
  if (file.mime.startsWith('video/') || VIDEO.test(file.file_name)) return 'Videos';
  if (file.mime.startsWith('text/') || DOCUMENT.test(file.file_name)) return 'Documents';
  return 'Other';
}

/** Comments with their replies, oldest reply first; a reply whose comment is gone stands on its own. */
export function threads<C extends { id: string; parent_id: string | null }>(comments: C[]): { root: C; replies: C[] }[] {
  const roots = comments.filter((c) => !c.parent_id || !comments.some((x) => x.id === c.parent_id));
  return roots.map((root) => ({ root, replies: comments.filter((c) => c.parent_id === root.id) }));
}

/** Whether two Markdown texts have the same words: the editor may write the same list or bold text with other marks. */
export function sameWords(a: string, b: string): boolean {
  const words = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return words(a) === words(b);
}

/** The fields of a change that something newer changed again. */
export function changedSince(h: { changes: { field: string }[] }, later: { changes: { field: string }[] }[]): string[] {
  const newer = new Set(later.flatMap((x) => x.changes.map((c) => c.field)));
  return h.changes.map((c) => c.field).filter((f) => newer.has(f));
}
