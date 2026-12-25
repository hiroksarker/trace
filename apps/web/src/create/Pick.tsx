import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../icons';

export interface Option { id: string; label: string; icon?: ReactNode; hint?: string }

/** A list to choose from, searched by typing: one choice, or several when `value` is a list. */
export function Pick({ label, options, value, onChange, placeholder, icon, clear, invalid, className = '', onSearch, busy }: {
  label: string;
  options: Option[];
  value: string | string[];
  onChange: (v: string | string[]) => void;
  /** What an empty field says, such as "Add Partner". */
  placeholder?: ReactNode;
  icon?: ReactNode;
  /** What taking the choice back is called; leave out when there is always one. */
  clear?: string;
  invalid?: boolean;
  className?: string;
  /** Searches elsewhere as someone types, when `options` is only part of the list. */
  onSearch?: (text: string) => void;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const many = Array.isArray(value);
  const chosen = many ? value : value ? [value] : [];
  const words = text.trim().toLowerCase();
  const shown = [
    ...(clear && !many && value && !words ? [{ id: '', label: clear }] : []),
    ...(words && !onSearch ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(words)) : options),
  ];
  const first = options.find((o) => o.id === chosen[0]);

  const close = (focus = true) => {
    setOpen(false);
    setText('');
    if (focus) button.current?.focus();
  };
  const pick = (o: Option) => {
    if (many) onChange(value.includes(o.id) ? value.filter((v) => v !== o.id) : [...value, o.id]);
    else {
      onChange(o.id);
      close();
    }
  };
  useEffect(() => {
    if (!open) return;
    onSearch?.('');
    pop.current?.scrollIntoView({ block: 'nearest' });
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  return (
    <div className={`ci-pick ${className}`} ref={box}>
      {many && chosen.length > 0 && (
        <span className="ci-chips">
          {chosen.map((v) => (
            <span key={v} className="ci-chip">
              {options.find((o) => o.id === v)?.label ?? v}
              <button type="button" aria-label={`Remove ${options.find((o) => o.id === v)?.label ?? v}`} onClick={() => onChange(value.filter((x) => x !== v))}>×</button>
            </span>
          ))}
        </span>
      )}
      <button
        ref={button} type="button" className={`ci-pick-button${chosen.length ? ' has' : ''}`}
        aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-invalid={invalid || undefined}
        onClick={() => (open ? close() : (setAt(Math.max(0, shown.findIndex((o) => o.id && o.id === chosen[0]))), setOpen(true)))}
      >
        {many && chosen.length > 0 ? <><Icon name="plus" /><span className="ci-empty">Add another</span></> : first
          ? <>{first.icon ?? icon}<span>{first.label}</span></>
          : <>{icon}<span className="ci-empty">{chosen.length ? chosen[0] : placeholder}</span></>}
      </button>
      {open && (
        <div className="ci-pop" ref={pop}>
          {(options.length > 7 || onSearch) && (
            <span className="ci-pop-search"><Icon name="search" /><input autoFocus value={text} placeholder="Search" aria-label={`Search ${label}`} onChange={(e) => (setText(e.target.value), setAt(0), onSearch?.(e.target.value))} onKeyDown={keys} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={`${id}-${at}`} /></span>
          )}
          <ul
            ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={many || undefined} tabIndex={-1} onKeyDown={keys}
          >
            {shown.map((o, n) => (
              <li
                key={o.id} id={`${id}-${n}`} role="option" aria-selected={chosen.includes(o.id)} className={`${n === at ? 'at' : ''}${o.id ? '' : ' meta'}`}
                onMouseMove={() => setAt(n)} onMouseDown={(e) => (e.preventDefault(), pick(o))}
              >
                {many && <input type="checkbox" readOnly tabIndex={-1} checked={chosen.includes(o.id)} />}
                {o.icon}<span>{o.label}</span>{o.hint && <span className="meta">{o.hint}</span>}
                {!many && o.id && chosen.includes(o.id) && <Icon name="check" className="ci-tick" />}
              </li>
            ))}
            {!shown.length && <li className="meta none">{busy ? 'Searching…' : words ? 'Nothing matches' : 'Nothing to choose from yet'}</li>}
          </ul>
        </div>
      )}
      {open && options.length <= 7 && !onSearch && <Keys onKey={keys} />}
    </div>
  );

  function keys(e: { key: string; preventDefault: () => void; stopPropagation: () => void }) {
    if (e.key === 'ArrowDown') setAt((a) => Math.min(a + 1, shown.length - 1));
    else if (e.key === 'ArrowUp') setAt((a) => Math.max(a - 1, 0));
    else if (e.key === 'Enter') shown[at] && pick(shown[at]);
    else if (e.key === 'Escape') close();
    else {
      if (e.key === 'Tab') close(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}

/** Arrow keys for a short list, which has no search box to hold the focus. Caught first, so Escape closes only the list. */
function Keys({ onKey }: { onKey: (e: KeyboardEvent) => void }) {
  const now = useRef(onKey);
  now.current = onKey;
  useEffect(() => {
    const on = (e: KeyboardEvent) => now.current(e);
    document.addEventListener('keydown', on, true);
    return () => document.removeEventListener('keydown', on, true);
  }, []);
  return null;
}
