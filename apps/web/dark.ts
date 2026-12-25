import type { Declaration, Plugin } from 'postcss';

/**
 * Dark mode without a second set of colours. Every colour in the CSS becomes `light-dark(as written, for the dark)`
 * when it is built, so a new page is dark too and nobody writes a colour twice. `src/dark.css` has the few picked by hand.
 *
 * What a colour turns into depends on where it is: light backgrounds and lines go dark, dark text goes light, and
 * strong colours such as a red badge stay, with a brighter version (`--name-text`) for text.
 */

type Oklch = { l: number; c: number; h: number; a: number };

function parse(text: string): Oklch | null {
  let rgb: number[];
  let a = 1;
  if (text.toLowerCase() === 'white') rgb = [255, 255, 255];
  else if (text.toLowerCase() === 'black') rgb = [0, 0, 0];
  else if (text[0] === '#') {
    const hex = text.length < 6 ? [...text.slice(1)].map((x) => x + x).join('') : text.slice(1);
    rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    if (hex.length === 8) a = parseInt(hex.slice(6), 16) / 255;
  } else {
    const parts = text.slice(text.indexOf('(') + 1, -1).split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.slice(0, 3).some((x) => !/^[\d.]+$/.test(x))) return null;
    rgb = parts.slice(0, 3).map(Number);
    if (parts[3]) a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : Number(parts[3]);
  }
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, a };
}

const round = (n: number) => Number(n.toFixed(3));
const write = ({ l, c, h, a }: Oklch) => `oklch(${round(l)} ${round(c)} ${Math.round(h)}${a < 1 ? ` / ${round(a)}` : ''})`;

type Role = 'text' | 'surface';

/** The dark counterpart of a colour, or null to keep it. */
export function darkOf(color: string, role: Role): string | null {
  const o = parse(color);
  if (!o || o.a === 0) return null;
  if (role === 'text') {
    if (o.l > 0.97) return null; // White text sits on a strong colour, which stays.
    if (o.l > 0.8) return write({ ...o, l: 0.5 });
    const l = 1.07 - 0.66 * o.l;
    return write(o.c > 0.05 ? { ...o, l: Math.max(l, 0.76), c: Math.min(o.c * 0.85, 0.14) } : { ...o, l });
  }
  if (o.l < 0.75) return null;
  const l = 0.225 + (1 - o.l) * 1.3;
  // Greys get the page's slight blue, or they look brown beside it.
  return write(o.c < 0.02 ? { ...o, l, c: 0.01, h: 256 } : { ...o, l, c: Math.min(o.c * 1.3, 0.07) });
}

const COLOR = /url\((?:"[^"]*"|'[^']*'|[^)]*)\)|light-dark\(.*\)|#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|rgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])/gi;
const TEXT = /^(color|fill|stroke|caret-color|text-decoration(-color)?|-webkit-text-fill-color)$/;
const swap = (value: string, role: Role) =>
  value.replace(COLOR, (c) => {
    if (/^(url|light-dark)/i.test(c)) return c;
    const dark = darkOf(c, role);
    return dark ? `light-dark(${c}, ${dark})` : c;
  });
const shadow = (value: string) =>
  // A ring in white is there to match the card behind it.
  value.replace(/(?<![\w-])(?:#fff(?:fff)?|white)(?![\w-])/gi, (c) => `light-dark(${c}, ${darkOf(c, 'surface')})`).replace(/((?:0 ){3}1px )?(rgba?\([^()]*\))/g, (all, line: string | undefined, c: string) => {
    const o = parse(c);
    if (!o || o.l > 0.4) return all;
    return `${line ?? ''}light-dark(${c}, ${line ? `rgb(255 255 255 / ${round(Math.min(o.a * 1.6, 0.2))})` : `rgb(0 0 0 / ${round(Math.min(o.a * 3, 0.7))})`})`;
  });

/** `var(--brand)` as text is `--brand-text` where there is one. */
const brighter = (value: string) =>
  value.replace(/var\((--(?!ink|page|surface|line|side)[\w-]+)(,[^()]*)?\)/g, (all, name: string) => (name.endsWith('-text') ? all : `var(${name}-text, ${all})`));

/** A declaration's value with its dark colours; for a named strong colour, the version for text too. */
export function darkValue(prop: string, value: string): { value: string; text?: string } {
  if (prop.startsWith('--')) {
    if (/shadow|lift|ring/.test(prop)) return { value: shadow(value) };
    if (/^--ink/.test(prop)) return { value: swap(value, 'text') };
    const alias = /^var\((--[\w-]+)\)$/.exec(value);
    if (alias) return { value, text: `var(${alias[1]}-text, ${value})` };
    const o = /^(#[0-9a-f]+|rgba?\([^()]*\))$/i.test(value) ? parse(value) : null;
    return { value: swap(value, 'surface'), ...(o && o.l < 0.75 ? { text: swap(value, 'text') } : {}) };
  }
  if (/shadow$/.test(prop)) return { value: shadow(value) };
  if (prop === 'fill') return { value: swap(value, 'text') };
  if (TEXT.test(prop)) return { value: swap(brighter(value), 'text') };
  return { value: swap(value, 'surface') };
}

export function darkColors(): Plugin {
  const done = new WeakSet<object>();
  return {
    postcssPlugin: 'trace-dark-colors',
    Declaration(decl: Declaration) {
      if (done.has(decl)) return;
      done.add(decl);
      const { value, text } = darkValue(decl.prop, decl.value);
      if (value !== decl.value) decl.value = value;
      if (text && !decl.prop.endsWith('-text')) decl.cloneAfter({ prop: `${decl.prop}-text`, value: text });
    },
  };
}
