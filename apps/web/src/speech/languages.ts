import type { SpeechLanguage } from '../api';
import { locale } from '../i18n';

const KEY = 'trace.speech';

const nameIn = (where: string | undefined, id: string) => {
  try {
    return new Intl.DisplayNames(where ? [where] : [], { type: 'language', fallback: 'none' }).of(id);
  } catch {
    return undefined;
  }
};
/** A language by its own name, and by the reader's: "বাংলা (Bangla)". */
export function languageName(id: string): string {
  const own = nameIn(id, id);
  const here = nameIn(locale, id);
  return own && here && own.toLowerCase() !== here.toLowerCase() ? `${own} (${here})` : own ?? here ?? id;
}

/** The language spoken last time on this device. */
export const savedSpeech = (all: SpeechLanguage[]) => all.find((l) => l.id === localStorage.getItem(KEY));
export const saveSpeech = (l: SpeechLanguage) => localStorage.setItem(KEY, l.id);

/** The languages with the person's own first, as their browser lists them, and the rest by name. */
export function inOrder(all: SpeechLanguage[], own: readonly string[] = navigator.languages): SpeechLanguage[] {
  const first = own.flatMap((tag) => {
    const { language, script } = new Intl.Locale(tag).maximize();
    return all.find((l) => l.id === `${language}-${script}`) ?? all.find((l) => l.id === language) ?? [];
  });
  const rest = all.filter((l) => !first.includes(l)).sort((a, b) => languageName(a.id).localeCompare(languageName(b.id), locale));
  return [...new Set([...first, ...rest])];
}
