import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test } from 'vitest';
import { translatable } from '../../i18n';
import { LANGUAGES, t, tr, tx, use, type Messages } from './index';

const dir = import.meta.dirname;
const read = (language: string): Messages => JSON.parse(readFileSync(join(dir, `${language}.json`), 'utf8'));
const texts = (code: string) => translatable(code, 'x.tsx').messages.map((m) => m.text);

afterEach(() => use({}, 'en'));

describe('translations', () => {
  const parts = (s: string) => [...new Set(s.match(/\{\d+\}|<\/?\d+>|\{'[{}]'\}/g) ?? [])].sort();
  test.each(LANGUAGES.filter((l) => l.id !== 'en').map((l) => l.id))('%s keeps every value and element of the English', (language) => {
    const broken = Object.entries(read(language)).filter(([english, own]) =>
      [own].flat().some((s) => !s.trim() || String(parts(s)) !== String(parts(english))));
    expect(broken).toEqual([]);
  });
  test('every file belongs to a language in the menu', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    expect(files.sort()).toEqual(LANGUAGES.map((l) => l.id).filter((l) => l !== 'en').sort());
  });
});

describe('what is read from a page', () => {
  test('a sentence stays whole, with its values and elements in place', () => {
    expect(texts('const a = <p>Ask <b>{who}</b> to open {n} pages.</p>;')).toEqual(['Ask <0>{0}</0> to open {1} pages.']);
  });
  test('a plural is a sentence for each count', () => {
    expect(translatable("const a = <p>{n} item{n === 1 ? '' : 's'} left</p>;", 'x.tsx').messages).toEqual([
      { text: '{0} item left', plural: true }, { text: '{0} items left', plural: true },
    ]);
  });
  test('titles, tr() and mark() count; code and class names do not', () => {
    expect(texts("const a = <i className=\"big box\" title=\"Close it\" />; const b = tr('Saved.'); const c = mark('All of it'); const d = 'some code';")).toEqual(['Close it', 'Saved.', 'All of it']);
  });
  test('spaces between values stay', () => {
    const code = "const a = <p title=\"Close it\"><b>{ref}</b> {name} · {at} <i>{x}</i></p>;";
    expect(translatable(code, 'x.tsx').code).toContain('<b>{ref}</b> {name} · {at} <i>{x}</i></p>');
    const beside = translatable('const a = <p><b>{ref}</b> <span>Saved it</span> {at}</p>;', 'x.tsx').code;
    expect(beside).toContain('<b>{ref}</b> <span>{__t("Saved it")}</span> {at}</p>');
  });
  test('tr(a ?? b) looks up whichever it is', () => {
    expect(translatable('const a = tr(x.state ?? y);', 'x.tsx').code).toContain('(__t(x.state) ?? __t(y))');
  });
});

describe('what people write', () => {
  test('is never looked up, so a ticket called "Security" keeps its name', () => {
    const src = join(dir, '..');
    const found = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).flatMap((f) =>
      [...readFileSync(join(src, f), 'utf8').matchAll(/\btr\([^`')]*[.!]\.?(title|body|text|comment|description)\b[^)]*\)/g)].map((m) => `${f}: ${m[0]}`));
    expect(found).toEqual([]);
  });
});

describe('what is shown', () => {
  test('English is what the page says', () => {
    expect(t('Moved {0} to {1}', ['WEB-1', 'Done'])).toBe('Moved WEB-1 to Done');
    expect(tr('A name the team made up')).toBe('A name the team made up');
  });
  test('a translation can put values in its own order', () => {
    use({ 'Moved {0} to {1}': '{1} ← {0}' }, 'ja');
    expect(t('Moved {0} to {1}', ['WEB-1', 'Done'])).toBe('Done ← WEB-1');
  });
  test('Polish picks between few and many', () => {
    use({ '{0} items': ['{0} elementy', '{0} elementów'] }, 'pl');
    expect([2, 5, 22].map((n) => t('{0} items', [n], n))).toEqual(['2 elementy', '5 elementów', '22 elementy']);
  });
  test('elements keep their place in the sentence, and values are not read as markup', () => {
    use({ 'Ask <0>{0}</0> first': 'Zuerst <0>{0}</0> fragen' }, 'de');
    const html = renderToStaticMarkup(createElement('p', null, tx('Ask <0>{0}</0> first', ['<1>{0}'], [createElement('b')])));
    expect(html).toBe('<p>Zuerst <b>&lt;1&gt;{0}</b> fragen</p>');
  });
});
