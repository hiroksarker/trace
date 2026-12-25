import { cloneElement, createElement, Fragment, type ReactElement, type ReactNode } from 'react';

/** The languages Trace speaks, each by its own name. `locale` writes its dates and numbers. */
export const LANGUAGES = [
  { id: 'en', name: 'English', locale: undefined },
  { id: 'de', name: 'Deutsch', locale: 'de' },
  { id: 'fr', name: 'Français', locale: 'fr' },
  { id: 'es', name: 'Español', locale: 'es' },
  { id: 'it', name: 'Italiano', locale: 'it' },
  { id: 'pl', name: 'Polski', locale: 'pl' },
  { id: 'zh', name: '简体中文', locale: 'zh-CN' },
  { id: 'ja', name: '日本語', locale: 'ja' },
  { id: 'ko', name: '한국어', locale: 'ko' },
] as const;
export type Language = (typeof LANGUAGES)[number]['id'];

/** English to the chosen language. A list holds plural forms: [few, many] in Polish. */
export type Messages = Record<string, string | string[]>;

let messages: Messages = {};
/** For `toLocaleString` and `Intl`. English keeps the browser's own way of writing dates. */
export let locale: string | undefined;

/** English until someone chooses. */
export function savedLanguage(): Language {
  const l = localStorage.getItem('trace.language');
  return LANGUAGES.some((x) => x.id === l) ? (l as Language) : 'en';
}

/** Text in constants is translated once, when its file loads, so a new language starts the page again. */
export function chooseLanguage(language: Language) {
  localStorage.setItem('trace.language', language);
  window.location.reload();
}

const files = import.meta.glob<{ default: Messages }>('./*.json');

/** Loads the chosen language. Runs before the rest of the app is loaded. */
export async function loadLanguage(language: Language = savedLanguage()) {
  document.documentElement.lang = LANGUAGES.find((l) => l.id === language)!.locale ?? 'en';
  if (language === 'en') return;
  use((await files[`./${language}.json`]()).default, language);
}

export function use(next: Messages, language: Language) {
  messages = next;
  locale = LANGUAGES.find((l) => l.id === language)!.locale;
}

function find(text: string, count?: number): string {
  const found = Object.hasOwn(messages, text) ? messages[text] : text;
  if (typeof found === 'string') return found;
  // Intl knows which form a number takes: in Polish 2 to 4 are "few", 5 and more are "many".
  return new Intl.PluralRules(locale).select(count ?? 0) === 'few' ? found[0] : found[1];
}

/**
 * For text in code: `tr('Saved.')`, `tr(`Removed ${name}.`)`, or `tr(value)` for text that comes from a list. The build
 * (i18n.ts) turns the first two into lookups with the values apart, so this only runs for the last.
 */
export function tr(text: string): string;
export function tr(text: string | null | undefined): string | null | undefined;
export function tr(text: string | null | undefined) {
  return t(text);
}
/** Lists text for translators where it is also compared or saved, so it has to stay English. Show it with `tr(value)`. */
export const mark = <T extends string>(text: T): T => text;

const PART = /\{'([{}])'\}|\{(\d+)\}|<(\d+)>|<\/(\d+)>/g;

/** A text in the chosen language. See i18n.ts beside the source for what can go in it. */
export function t(text: string, values?: unknown[], count?: number): string;
export function t<T extends string | null | undefined>(text: T): T;
export function t(text: string | null | undefined, values: unknown[] = [], count?: number) {
  if (!text) return text;
  return find(text, count).replace(PART, (_, brace, i) => (brace ? brace : String(values[i] ?? '')));
}

/** The same for a sentence with elements in it. */
export function tx(text: string, values: ReactNode[], tags: ReactElement[], count?: number): ReactNode {
  const top: ReactNode[] = [];
  const open: { tag: number; children: ReactNode[] }[] = [{ tag: -1, children: top }];
  const add = (node: ReactNode) => open[open.length - 1].children.push(node);
  const whole = find(text, count);
  let at = 0;
  for (const m of whole.matchAll(PART)) {
    if (m.index > at) add(whole.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) add(m[1]);
    else if (m[2]) add(values[Number(m[2])]);
    else if (m[3]) open.push({ tag: Number(m[3]), children: [] });
    else if (open.length > 1) {
      const done = open.pop()!;
      add(cloneElement(tags[done.tag], undefined, ...done.children));
    }
  }
  if (at < whole.length) add(whole.slice(at));
  return createElement(Fragment, null, ...top);
}
