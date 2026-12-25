import { tr } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { Api, PickedItem } from './api';

/**
 * Finds a story, epic or task by typing part of its title or key. It asks the server for a few
 * matches at a time, so a project with tens of thousands of items opens instantly.
 */
export function ItemSearch({
  api,
  projectKey,
  value = '',
  onPick,
  exclude = [],
  placeholder = tr('Search stories and epics…'),
  label,
  required,
  clearOnPick,
}: {
  api: Api;
  projectKey: string;
  /** The ref picked so far, shown in the box. */
  value?: string;
  onPick: (ref: string) => void;
  exclude?: string[];
  placeholder?: string;
  label?: string;
  required?: boolean;
  /** Empty the box after a pick, for adding several in a row. */
  clearOnPick?: boolean;
}) {
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<PickedItem | null>(null);
  const [found, setFound] = useState<PickedItem[]>([]);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!value) setChosen(null);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.pickItems(projectKey, text.trim(), 20).then(
        (r) => live && (setFound(r), setAt(0), setLoading(false)),
        () => live && (setFound([]), setLoading(false)),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, projectKey, text, open]);

  useEffect(() => {
    box.current?.setCustomValidity(tr(required && !value ? 'Pick a story or epic from the list' : ''));
  }, [required, value]);

  const shown = found.filter((i) => !exclude.includes(i.ref));
  const pick = (i: PickedItem) => {
    onPick(i.ref);
    setChosen(clearOnPick ? null : i);
    setText('');
    setOpen(false);
  };
  const display = open ? text : chosen && value === chosen.ref ? `${chosen.ref} ${chosen.title}` : value;

  return (
    <span className="item-search">
      <input
        ref={box}
        value={display}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAt((a) => Math.min(a + 1, shown.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAt((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && open && shown[at]) {
            e.preventDefault();
            pick(shown[at]);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && (
        <ul className="item-search-list" role="listbox">
          {shown.map((i, n) => (
            <li
              key={i.ref}
              role="option"
              aria-selected={n === at}
              className={n === at ? 'at' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(i);
              }}
              onMouseEnter={() => setAt(n)}
            >
              <span className="mono">{i.ref}</span>
              <span className={`type-tag ${i.type}`}>{tr(i.type)}</span>
              <span className="t">{i.title}</span>
              {i.status === 'done' && <span className="meta">done</span>}
            </li>
          ))}
          {!shown.length && <li className="meta none">{loading ? 'Searching…' : 'Nothing matches'}</li>}
        </ul>
      )}
    </span>
  );
}
