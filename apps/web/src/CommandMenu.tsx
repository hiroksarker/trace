import { tr } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Api, SearchHit } from './api';
import { Icon } from './icons';
import type { Page, View } from './engine/pages';

/** One row of the command menu: a page, a project, an action or a work item. */
interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: string;
  run: () => void;
}

/**
 * Cmd/Ctrl+K: jump to any page, project or work item, or start an action, from the keyboard.
 * Pages and projects match as you type; work items come from search once two letters are in.
 */
export function CommandMenu({
  api,
  projects,
  projectKey,
  pages,
  onClose,
  onProject,
  onView,
  onQuery,
  onCreate,
  onCreateProject,
  onOpenItem,
}: {
  api: Api;
  projects: { key: string; name: string }[];
  projectKey: string;
  /** The pages this person can open. */
  pages: Page[];
  onClose: () => void;
  onProject: (key: string) => void;
  onView: (v: View) => void;
  onQuery: (q: string) => void;
  onCreate: () => void;
  /** Missing for people who may not make projects. */
  onCreateProject?: () => void;
  onOpenItem: (ref: string) => void;
}) {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const q = text.trim();

  // Work items: a key such as SHOP-12 or words from a title, searched a moment after typing stops.
  useEffect(() => {
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      const scope = projectKey ? `project = ${projectKey} AND ` : '';
      const tql = /^[a-z]+-\d+$/i.test(q) ? `key = ${q.toUpperCase()}` : `${scope}text ~ "${q.replace(/"/g, '')}"`;
      api.search(tql).then((r) => setHits(r.items.slice(0, 8)), () => setHits([]));
    }, 140);
    return () => clearTimeout(t);
  }, [api, q, projectKey]);

  const commands = useMemo(() => {
    const done = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const all: Command[] = [];
    if (projectKey) {
      all.push({ id: 'create', group: tr('Actions'), label: tr('Create work item'), hint: 'C', icon: 'plus', run: done(onCreate) });
    }
    if (onCreateProject) all.push({ id: 'create-project', group: tr('Actions'), label: tr('Create project'), icon: 'plus', run: done(onCreateProject) });
    all.push({ id: 'tql', group: tr('Actions'), label: tr(q ? `Search all work for “${q}”` : 'Search work with TQL'), icon: 'search',
      run: done(() => onQuery(q ? `text ~ "${q.replace(/"/g, '')}"` : projectKey ? `project = ${projectKey}` : '')) });
    for (const p of pages) {
      all.push({ id: `v-${p.id}`, group: tr('Go to'), label: p.command ?? p.title, icon: p.icon, run: done(() => onView(p.id)) });
    }
    for (const p of projects) {
      all.push({ id: `p-${p.key}`, group: tr('Projects'), label: p.name, hint: p.key, icon: 'board', run: done(() => onProject(p.key)) });
    }
    const words = q.toLowerCase();
    const matched = words ? all.filter((c) => `${c.label} ${c.hint ?? ''} ${c.group}`.toLowerCase().includes(words)) : all;
    const items: Command[] = hits.map((h) => ({
      id: `i-${h.ref}`, group: tr('Work items'), label: h.title, hint: h.ref,
      icon: ['story', 'bug', 'task', 'epic'].includes(h.type) ? h.type : 'task', run: done(() => onOpenItem(h.ref)),
    }));
    // Items first once someone types a key or title; pages and projects first otherwise.
    return words ? [...items, ...matched.filter((c) => c.id !== 'tql'), ...matched.filter((c) => c.id === 'tql')] : matched;
  }, [q, hits, projects, projectKey, pages, onClose, onProject, onView, onQuery, onCreate, onCreateProject, onOpenItem]);

  useEffect(() => setAt(0), [q, hits]);
  useEffect(() => {
    list.current?.querySelector('.cmd.at')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  let lastGroup = '';
  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Command menu">
        <div className="palette-input">
          <Icon name="search" />
          <input
            autoFocus
            placeholder="Type a command, page, project or work item…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAt((n) => Math.min(n + 1, commands.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((n) => Math.max(n - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                commands[at]?.run();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
            aria-label="Command"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" ref={list}>
          {commands.length === 0 && <p className="palette-empty">Nothing matches “{q}”.</p>}
          {commands.map((c, n) => {
            const head = c.group !== lastGroup ? c.group : '';
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head && <div className="palette-group">{head}</div>}
                <button className={`cmd${n === at ? ' at' : ''}`} onMouseMove={() => n !== at && setAt(n)} onClick={c.run}>
                  <span className={c.id.startsWith('i-') ? `type-badge ${c.icon}` : 'cmd-icon'}>
                    <Icon name={c.icon} />
                  </span>
                  <span className="cmd-label">{c.label}</span>
                  {c.hint && <span className="cmd-hint">{c.hint}</span>}
                  {n === at && <Icon name="enter" className="cmd-enter" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
          <span><kbd>↵</kbd> to open</span>
          <span><kbd>/</kbd> search with TQL</span>
        </div>
      </div>
    </div>
  );
}
