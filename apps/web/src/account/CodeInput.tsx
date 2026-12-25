import { tr } from '../i18n';
import './twostep.css';

/** Where a code from the phone, or a recovery code, is typed. */
export function CodeInput({ value, onChange, label = tr('Code from your app'), recovery = false }: { value: string; onChange: (v: string) => void; label?: string; recovery?: boolean }) {
  return (
    <input
      className="ts-code" aria-label={label} placeholder={recovery ? 'xxxxx-xxxxx' : '123 456'} value={value} required autoFocus
      autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} maxLength={recovery ? 20 : 9} autoCapitalize="none" spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
