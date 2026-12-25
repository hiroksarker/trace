import { chooseLanguage, LANGUAGES, savedLanguage, t, type Language } from './index';

/** Each language by its own name, so people find theirs whatever the page is in now. */
export function LanguagePick({ id }: { id?: string }) {
  return (
    <select id={id} className="language-pick" aria-label={id ? undefined : t('Language')} value={savedLanguage()} onChange={(e) => chooseLanguage(e.target.value as Language)}>
      {LANGUAGES.map((l) => <option key={l.id} value={l.id} lang={l.locale ?? 'en'}>{l.name}</option>)}
    </select>
  );
}
