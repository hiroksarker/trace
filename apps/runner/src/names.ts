/**
 * Finding a button or field again after it was renamed. Only a name that clearly means the same thing is
 * taken; anything less fails the step, as it should. Checks ("See ...") are never healed.
 */

/** Words people use for one thing. */
const SAME: [RegExp, string][] = [
  [/\b(?:log ?in|log on|sign ?in|sign on)\b/g, 'signin'],
  [/\b(?:log ?out|log off|sign ?out|sign off)\b/g, 'signout'],
  [/\b(?:sign ?up|register|create (?:an )?account)\b/g, 'signup'],
  [/\b(?:check ?out)\b/g, 'checkout'],
  [/\b(?:e-?mail)\b/g, 'email'],
  [/\b(?:cart|basket|bag)\b/g, 'cart'],
  [/\b(?:phone|telephone|mobile)\b/g, 'phone'],
  [/\b(?:zip|post(?:al)?) ?code\b/g, 'postcode'],
];
const SMALL = new Set(['a', 'an', 'the', 'your', 'my', 'to', 'of', 'for', 'please', 'now']);

const wordsOf = (name: string): string[] => {
  let s = name.toLowerCase().replace(/[’']/g, '');
  for (const [re, to] of SAME) s = s.replace(re, to);
  const words = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const big = words.filter((w) => !SMALL.has(w));
  return big.length ? big : words;
};

/** Words that change what a button does. A name may not gain or lose one. */
const TELLING =
  /^(?:no|not|dont|never|un\w+|cancel|delete|remove|discard|reject|decline|deny|disable|enable|off|on|in|out|add|clear|reset|pay|buy|refund|next|previous|back|all|signin|signout|signup)$/;

/** How alike two names are, from 0 to 1. */
export function alike(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.length || !y.length) return 0;
  const numbers = (w: string[]) => w.filter((s) => /\d/.test(s)).sort().join(' ');
  if (numbers(x) !== numbers(y)) return 0;
  const telling = (w: string[]) => w.filter((s) => TELLING.test(s)).sort().join(' ');
  if (telling(x) !== telling(y)) return 0;
  const left = [...y];
  let same = 0;
  for (const w of x) {
    const i = left.findIndex((v) => v === w || oneTypo(v, w));
    if (i >= 0) {
      left.splice(i, 1);
      same++;
    }
  }
  return (2 * same) / (x.length + y.length);
}

/** "Adress" and "address", "color" and "colour": long words one letter apart. */
function oneTypo(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [ra, rb] = [a.slice(i), b.slice(i)];
  return ra.slice(1) === rb || ra === rb.slice(1) || ra.slice(1) === rb.slice(1);
}

const ENOUGH = 0.65;

/** The place in `names` of the one that means the same as `wanted`; null when none does, or two might. */
export function sameThing(wanted: string, names: string[]): number | null {
  const scored = names.map((name, i) => ({ i, name, score: alike(wanted, name) })).filter((s) => s.score >= ENOUGH).sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const rival = scored.find((s) => s.name !== scored[0].name);
  if (rival && scored[0].score - rival.score < 0.1) return null;
  // The same name twice is no safer to choose between than two names.
  if (scored.filter((s) => s.name === scored[0].name).length > 1) return null;
  return scored[0].i;
}
