import type { JiraExtras } from './jira-extras.js';

/**
 * Parses CSV as Jira and TestRail export it (RFC 4180): quoted fields may hold
 * commas, doubled quotes and line breaks. Returns rows of raw cells.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // byte order mark
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Rows as objects keyed by header. Exports repeat some headers (Jira writes one
 * "Sprint" column per sprint); those come back as arrays under `all`.
 */
export interface CsvRecord {
  /** First non-empty value for a header, matched case-insensitively. */
  get(...names: string[]): string;
  /** Every non-empty value under any of the headers. */
  all(...names: string[]): string[];
  /** Whether the source has this column at all, even when it is empty here. */
  has(name: string): boolean;
  /** Sprints it was in before its latest, when the source gives their state and dates (Jira's API does). */
  pastSprints?: { name: string; state: string; start: string; end: string }[];
  /** People, comments and links, which only Jira's API gives. */
  extras?: JiraExtras;
}

export function records(text: string): { headers: string[]; rows: CsvRecord[] } {
  const [header = [], ...body] = parseCsv(text);
  const headers = header.map((h) => h.trim());
  const index = new Map<string, number[]>();
  headers.forEach((h, i) => {
    const k = h.toLowerCase();
    index.set(k, [...(index.get(k) ?? []), i]);
  });
  const cols = (names: string[]) => names.flatMap((n) => index.get(n.toLowerCase()) ?? []);
  const rows = body.map((cells): CsvRecord => {
    const all = (...names: string[]) => cols(names).map((i) => (cells[i] ?? '').trim()).filter(Boolean);
    return { all, get: (...names) => all(...names)[0] ?? '', has: (name) => index.has(name.toLowerCase()) };
  });
  return { headers, rows };
}
