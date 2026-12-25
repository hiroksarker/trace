import { tr } from './i18n';

/**
 * A compact multi-pick: a button that names what is picked ("All types" when nothing is) and
 * opens a list of checkboxes. Used for issue types, roles, fields and checklists in settings.
 */
export function MultiPick({
  label,
  options,
  value,
  onChange,
  none = tr('All'),
  disabled = false,
}: {
  label: string;
  options: { id: string; name: string }[];
  value: string[];
  onChange: (next: string[]) => void;
  /** What an empty pick reads as. */
  none?: string;
  disabled?: boolean;
}) {
  const names = options.filter((o) => value.includes(o.id)).map((o) => o.name);
  const shown = names.length === 0 ? none : names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
  return (
    <details className={`multi-pick${disabled ? ' disabled' : ''}`}>
      <summary aria-label={label} title={names.join(', ') || none} className={names.length ? 'on' : ''}>
        {shown}
      </summary>
      <div className="multi-pick-list" role="group" aria-label={label}>
        {options.map((o) => (
          <label key={o.id}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={value.includes(o.id)}
              onChange={() => onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id])}
            />
            {o.name}
          </label>
        ))}
        {value.length > 0 && (
          <button className="link" disabled={disabled} onClick={() => onChange([])}>
            Clear ({none.toLowerCase()})
          </button>
        )}
      </div>
    </details>
  );
}

/** Comma-separated words in a text box, kept as a list. */
export function ListInput({
  value, onChange, placeholder, label, disabled = false,
}: { value: string[]; onChange: (next: string[]) => void; placeholder?: string; label: string; disabled?: boolean }) {
  return (
    <input
      className="list-input"
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      defaultValue={value.join(', ')}
      onBlur={(e) => onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))}
    />
  );
}
