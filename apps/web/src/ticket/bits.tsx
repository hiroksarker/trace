import { tr } from '../i18n';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Api, DocNode, Member, TicketActivity, WorkflowState } from '../api';
import { useHooks } from '../Docs';
import type { MarkdownHooks } from '../Markdown';
import { Icon } from '../icons';

/** What the pieces of a ticket share. */
export interface TicketEnv {
  api: Api;
  /** The ticket's key, such as SHOP-12, and its project's. */
  itemRef: string;
  projectKey: string;
  /** The caller's id in this workspace. */
  meId: string;
  /** Whether the caller may change fields, and whether they may comment. */
  canEdit: boolean;
  canComment: boolean;
  /** Whether the caller administers the project, so may remove other people's comments and files. */
  canAdmin: boolean;
  members: Member[];
  hooks: MarkdownHooks;
  aiReady: boolean;
  onOpenItem: (ref: string) => void;
  /** Saves something, then reads the ticket again; false when it failed (the error is on the page). */
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  busy: boolean;
}

export const projectOf = (ref: string) => ref.slice(0, ref.lastIndexOf('-'));

const PRIORITY: Record<string, { label: string; color: string; path: string }> = {
  urgent: { label: tr('Urgent'), color: '#c9372c', path: 'M4 9l4-4 4 4M4 12.5l4-4 4 4' },
  high: { label: tr('High'), color: '#e2483d', path: 'M4 10l4-4 4 4' },
  medium: { label: tr('Medium'), color: '#e06c00', path: 'M3.5 6.5h9M3.5 9.5h9' },
  low: { label: tr('Low'), color: '#1d7afc', path: 'M4 6l4 4 4-4' },
  none: { label: tr('None'), color: '#8590a2', path: 'M4 8h8' },
};
export const PRIORITIES = Object.entries(PRIORITY).map(([id, p]) => ({ id, label: p.label }));

export function PriorityIcon({ id }: { id: string }) {
  const p = PRIORITY[id] ?? PRIORITY.none;
  return (
    <svg className="icon" width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={`${p.label} priority`}>
      <title>{p.label}</title>
      <path d={p.path} fill="none" stroke={p.color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Stepped by the golden angle, so names that hash close together still look apart. */
const hue = (s: string) => ([...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) * 137.5) % 360;

/** A person's initials in their colour; an agent shows a spark, and nobody a dashed ring. */
export function Avatar({ name, size = 24 }: { name: string | null | undefined; size?: number }) {
  const style = { width: size, height: size, fontSize: size * 0.4 };
  if (!name) return <span className="tk-avatar none" style={style} title="Unassigned"><Icon name="user" /></span>;
  if (name.startsWith('agent:')) return <span className="tk-avatar agent" style={style} title={personName(name)}><Icon name="sparkle" /></span>;
  const initials = name.split(/[\s@._:-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  return <span className="tk-avatar" style={{ ...style, background: `hsl(${hue(name)} 45% 40%)` }} title={name}>{initials}</span>;
}

/** Who did something, as people read it: "agent:helper" is "helper (agent)". */
export const personName = (actor: string) => (actor.startsWith('agent:') ? `${actor.slice(6)} (agent)` : actor);

const stored = (id: string, fallback: boolean) => {
  const v = localStorage.getItem(`trace.ticket.${id}`);
  return v === null ? fallback : v === 'open';
};

/** A part of the ticket that folds away, and stays as each person left it. */
export function Section({ id, title, count, actions, open: start = true, className = '', children }: {
  id: string; title: string; count?: ReactNode; actions?: ReactNode; open?: boolean; className?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(() => stored(id, start));
  return (
    <section className={`tk-section ${className}${open ? '' : ' shut'}`} aria-label={title}>
      <div className="tk-section-head">
        <button
          className="tk-fold"
          aria-expanded={open}
          onClick={() => {
            localStorage.setItem(`trace.ticket.${id}`, open ? 'shut' : 'open');
            setOpen(!open);
          }}
        >
          <Icon name="chevron" /> <span>{title}</span>
          {count !== undefined && <span className="tk-count">{count}</span>}
        </button>
        {actions && <span className="tk-section-actions">{actions}</span>}
      </div>
      {open && <div className="tk-section-body">{children}</div>}
    </section>
  );
}

/** A button that opens a small menu, closed by a click elsewhere or Escape. */
export function Menu({ label, icon, text, title, children, right }: {
  label: string; icon?: string; text?: ReactNode; title?: string; right?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Caught on the way down, so Escape closes this menu and not the ticket behind it.
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return (
    <span className="tk-menu" ref={box}>
      <button type="button" className={`ghost${text ? '' : ' icon-only'}`} aria-label={label} title={title ?? label} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} />}{text}
      </button>
      {open && <div className={`tk-menu-pop${right ? ' right' : ''}`}>{children(() => setOpen(false))}</div>}
    </span>
  );
}

/** A status as a coloured drop-down, for a subtask in its parent's table. */
export function StatusPick({ workflow, typeId, value, stage, label, disabled, onPick }: {
  workflow: WorkflowState[]; typeId?: string | null; value: string | null | undefined; stage: string; label: string; disabled?: boolean; onPick: (id: string) => void;
}) {
  const states = workflow.filter((s) => s.id === value || !s.item_types?.length || (!!typeId && s.item_types.includes(typeId)));
  return (
    <select className={`tk-status stage-${stage}`} aria-label={label} value={value ?? ''} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
      {!value && <option value="">{stage}</option>}
      {states.map((s) => <option key={s.id} value={s.id}>{tr(s.name)}</option>)}
    </select>
  );
}

/** Copies text, also where the browser has no clipboard for pages opened over plain http. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}

/** A picture in a ticket's text. Files need the auth header, so it is fetched, then shown. */
export function TicketImage({ api, itemRef, id, alt }: { api: Api; itemRef: string; id: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    let gone = false;
    setFailed(false);
    api.ticketFile(itemRef, id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => !gone && setFailed(true));
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, itemRef, id]);
  if (failed) return <span className="doc-file-missing meta">{alt || 'Picture'} (removed)</span>;
  if (!url) return <span className="doc-img-loading" aria-label={`Loading ${alt}`} />;
  return <a href={url} target="_blank" rel="noreferrer" className="doc-img"><img src={url} alt={alt} loading="lazy" /></a>;
}

export async function downloadFile(api: Api, itemRef: string, id: string, name: string) {
  const url = await api.ticketFile(itemRef, id);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const NO_REFS: TicketActivity['refs'] = [];

/** Draws a ticket's text as Docs draws pages (live chips, page links, live lists), with its own files and people. */
export function useTicketHooks(
  api: Api, itemRef: string, activity: Pick<TicketActivity, 'refs' | 'links'> | null, meId: string, onOpenItem: (ref: string) => void, onOpenDoc?: (ref: string) => void,
): MarkdownHooks {
  const key = projectOf(itemRef);
  const refs = activity?.refs ?? NO_REFS;
  // Pages in the text, by title, are all the page tree these links need.
  const pages = useMemo(
    () => refs.filter((r) => r.kind === 'page' && r.ref.startsWith(`${key}-DOC-`)).map((r) => ({ number: Number(r.ref.split('-').pop()), title: r.title, emoji: '' }) as DocNode),
    [refs, key],
  );
  const openPage = useMemo(() => (n: number) => onOpenDoc?.(`${key}-DOC-${n}`), [key, onOpenDoc]);
  const base = useHooks(api, key, refs, pages, onOpenItem, openPage, undefined, activity?.links, onOpenDoc);
  return useMemo(() => ({
    ...base,
    renderAttachment: (id, label, image, k) =>
      image ? <TicketImage key={k} api={api} itemRef={itemRef} id={id} alt={label} /> : (
        <button key={k} className="link doc-file-link" title="Download" onClick={() => void downloadFile(api, itemRef, id, label).catch(() => undefined)}>{label}</button>
      ),
    renderMention: (id, name, k) => <span key={k} className={`dx-mention${id === meId ? ' me' : ''}`}>@{name}</span>,
  }), [base, api, itemRef, meId]);
}
