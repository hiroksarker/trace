/** Reading the documentation's Markdown, for docs-check.mjs and docs-site.mjs. */

/** The page without code, whose brackets and # signs are not links or headings. */
export const withoutCode = (md) => md.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '');

/** What a heading reads as, without Markdown marks. */
const plain = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>|[*`]/g, '').trim();

/** A page's headings in order, with the ids GitHub gives them. */
export function headings(md) {
  const seen = new Map();
  const out = [];
  for (const m of md.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[^\n]*$/gm, '').matchAll(/^(#{1,6}) (.+)$/gm)) {
    const text = plain(m[2]);
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ level: m[1].length, text, id: n ? `${base}-${n}` : base });
  }
  return out;
}
