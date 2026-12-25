// Lists the app's texts that a language has no translation for yet, and translations nothing uses any more.
//   npm run translations            a count for each language
//   npm run translations -- de      the texts themselves, ready to paste into src/i18n/de.json
//   npm run translations -- --prune takes out what nothing uses
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { translatable } from '../i18n.ts';

const src = join(import.meta.dirname, '..', 'src');
const texts = new Set();
for (const file of readdirSync(src, { recursive: true })) {
  if (!/\.tsx?$/.test(file) || /\.test\./.test(file) || /i18n.(index|LanguagePick)/.test(file)) continue;
  for (const m of translatable(readFileSync(join(src, file), 'utf8'), file).messages) texts.add(m.text);
}
const [pick] = process.argv.slice(2);
for (const file of readdirSync(join(src, 'i18n')).filter((f) => f.endsWith('.json'))) {
  const path = join(src, 'i18n', file);
  const language = file.slice(0, -5);
  const have = JSON.parse(readFileSync(path, 'utf8'));
  const missing = [...texts].filter((t) => !Object.hasOwn(have, t));
  const unused = Object.keys(have).filter((t) => !texts.has(t));
  if (pick === '--prune') writeFileSync(path, JSON.stringify(Object.fromEntries(Object.entries(have).filter(([t]) => texts.has(t))), null, 1) + '\n');
  if (pick === language) for (const t of missing) console.log(` ${JSON.stringify(t)}: "",`);
  else console.log(`${language}: ${texts.size - missing.length} of ${texts.size} translated, ${missing.length} missing, ${unused.length} not used${pick === '--prune' ? ' (taken out)' : ''}`);
}
