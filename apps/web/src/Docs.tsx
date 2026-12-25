import { locale, tr } from './i18n';
import { type DragEvent, type KeyboardEvent as ReactKeyboardEvent, lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  can, type Api, type ConfluenceLink, type ConfluenceSpace, type DocAttachment, type DocCard, type DocComment, type DocHit, type DocHome, type DocNode, type DocShortcut, type DocSpace, type DocSpaceHome, type DocPage, type DocRef, type DocStatus, type DocTemplate,
  type DocVersion, type DocVersionRow, type PageContent, type Project, type Readiness, type ReleaseRow, type SearchHit,
} from './api';
import { createPortal } from 'react-dom';
import { Icon } from './icons';
import { ItemSearch } from './ItemSearch';
import type { DocEditorHandle } from './editor/DocEditor';
import type { LiveSession } from './editor/live';
import { docHeadings, DocView, needsContent, sameDoc, setTask } from './editor/DocView';
import { headings, type LinkTarget, Markdown, type MarkdownHooks, toggleTask } from './Markdown';
import { useOffline } from './offline/use';
import { ScoreRing } from './ui';

// The visual editor is big, so it loads the first time someone edits a page.
const DocEditor = lazy(() => import('./editor/DocEditor').then((m) => ({ default: m.DocEditor })));

/**
 * Docs: each project is a space of pages, like Confluence, but wired into the work. Refs show
 * live status, ```tql blocks list items as they are now, ```release blocks show readiness, a
 * checklist turns into work items, and a page warns when the work it describes has moved on.
 */

const STATUS_LABEL: Record<DocStatus, string> = { draft: tr('Draft'), in_review: tr('In review'), verified: tr('Verified') };
const STAGE_LABEL: Record<string, string> = { backlog: tr('Backlog'), todo: tr('To do'), in_progress: tr('In progress'), in_review: tr('In review'), done: tr('Done') };

function ago(at: string): string {
  const s = (Date.now() - new Date(at).getTime()) / 1000;
  if (s < 60) return tr('just now');
  if (s < 3600) return tr(`${Math.floor(s / 60)} min ago`);
  if (s < 86_400) return tr(`${Math.floor(s / 3600)} h ago`);
  if (s < 86_400 * 30) return tr(`${Math.floor(s / 86_400)} d ago`);
  return new Date(at).toLocaleDateString(locale ?? 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const who = (actor: string) => actor.replace(/@.*/, '').replace(/^agent:/, '🤖 ');
const docNumber = (ref: string) => Number(/-DOC-(\d+)$/.exec(ref)?.[1] ?? 0);

/**
 * The name a page goes by in lists. A synced Confluence space's home page is usually titled
 * "Overview", so with several spaces they all look alike: it goes by its space's name instead.
 */
const nameOf = (p: { title: string; parent_id?: string | null; space?: string | null }) => (!p.parent_id && p.space ? p.space : p.title);

/** The pages of a tree under each parent ('' for the top level), in order. */
function childrenOf(tree: DocNode[]): Map<string, DocNode[]> {
  const map = new Map<string, DocNode[]>();
  for (const p of tree) {
    const k = p.parent_id ?? '';
    map.set(k, [...(map.get(k) ?? []), p]);
  }
  for (const list of map.values()) list.sort((a, b) => a.position - b.position || a.number - b.number);
  return map;
}

export function Docs({ api, project, onOpen, onOpenDoc, initialDoc }: {
  api: Api; project: Project; onOpen: (ref: string) => void; initialDoc?: string;
  /** Opens a page in another project, such as SHOP-DOC-3. */
  onOpenDoc?: (ref: string) => void;
}) {
  const key = project.key;
  const canEdit = can(project, 'edit_items');
  const admin = can(project, 'administer');
  const [tree, setTree] = useState<DocNode[] | null>(null);
  // Docs opens on For you, as Confluence does; a link to a page opens that page.
  const [current, setCurrent] = useState<number | null>(() => (initialDoc ? docNumber(initialDoc) : null));
  // The space picked with no page open: null is For you, 'own' is the project's own pages.
  const [picked, setPicked] = useState<string | null>(null);
  const [page, setPage] = useState<DocPage | null>(null);
  const [mode, setMode] = useState<'view' | 'edit' | 'history'>('view');
  const [creating, setCreating] = useState<{ parent: number | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<DocHit[] | null>(null);
  const [error, setError] = useState('');
  const [home, setHome] = useState<DocHome | null>(null);
  const [spaceHome, setSpaceHome] = useState<DocSpaceHome | null>(null);

  const loadTree = useCallback(() => api.docTree(key).then(setTree, (e) => setError(e.message)), [api, key]);
  useEffect(() => void loadTree(), [loadTree]);
  const loadHome = useCallback(() => api.docHome(key).then(setHome, (e) => setError(e.message)), [api, key]);

  // Each page's space: its top page's Confluence link, or 'own'.
  const spaceOf = useMemo(() => {
    const byId = new Map((tree ?? []).map((p) => [p.id, p]));
    const memo = new Map<string, string>();
    const of = (p: DocNode, depth = 0): string => {
      const hit = memo.get(p.id);
      if (hit) return hit;
      const parent = p.parent_id ? byId.get(p.parent_id) : undefined;
      const s = parent && depth < 60 ? of(parent, depth + 1) : p.link ?? 'own';
      memo.set(p.id, s);
      return s;
    };
    return new Map((tree ?? []).map((p) => [p.number, of(p)]));
  }, [tree]);
  const space = current ? spaceOf.get(current) ?? null : picked;
  const spaceInfo = home?.spaces.find((s) => s.id === space) ?? null;

  // For you's lists change as people read and write, so they load each time it shows.
  useEffect(() => {
    if (!current && !picked) void loadHome();
  }, [current, picked, loadHome]);
  useEffect(() => {
    if (!home) void loadHome();
  }, [home, loadHome]);
  useEffect(() => {
    if (!space) return setSpaceHome(null);
    api.docSpace(key, space).then(setSpaceHome, () => setSpaceHome(null));
  }, [api, key, space, tree]);

  // Every page starts folded, so a big space (a synced Confluence site) opens as a short list.
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  // A page opened from a link, a search or a list unfolds its parents, so it is in view.
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (!tree || current === shown.current) return;
    shown.current = current;
    const page = tree.find((p) => p.number === current);
    if (!page) return;
    const parentOf = new Map(tree.map((p) => [p.id, p.parent_id]));
    setOpened((o) => {
      const next = new Set(o);
      for (let p = page.parent_id; p; p = parentOf.get(p) ?? null) next.add(p);
      return next.size === o.size ? o : next;
    });
  }, [current, tree]);
  useEffect(() => {
    if (initialDoc) setCurrent(docNumber(initialDoc));
  }, [initialDoc]);

  const loadPage = useCallback(async (n: number) => {
    try {
      setPage(await api.doc(key, n));
      setError('');
    } catch (e) {
      setPage(null);
      setCurrent(null);
      setError((e as Error).message);
    }
  }, [api, key]);

  useEffect(() => {
    if (current) void loadPage(current);
    else setPage(null);
  }, [current, loadPage]);

  const open = (n: number | null, m: typeof mode = 'view') => {
    setMode(m);
    setCurrent(n || null);
    if (n === current && n) void loadPage(n);
  };
  const goHome = () => (setPicked(null), setQuery(''), open(null));
  const openSpace = (s: DocSpace) => {
    setPicked(s.id);
    setQuery('');
    open(s.homepage);
  };

  // Search: as you type, across this project's docs.
  useEffect(() => {
    const q = query.trim();
    if (!q) return setHits(null);
    const t = setTimeout(() => api.searchDocs(q, key).then(setHits, () => setHits([])), 180);
    return () => clearTimeout(t);
  }, [api, key, query]);

  const saved = (p: DocPage) => {
    setPage(p);
    void loadTree();
  };

  const star = async (s: DocSpace, on: boolean) => {
    try {
      const spaces = await api.starDocSpace(key, s.id, on);
      setHome((h) => (h ? { ...h, spaces } : h));
      if (!current && !picked) void loadHome();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // A synced space's pages hang under its home page; the project's own pages are at the top.
  const homepage = tree && spaceInfo?.homepage ? tree.find((p) => p.number === spaceInfo.homepage) ?? null : null;
  const roots = useMemo(() => {
    if (!tree || !space) return [];
    const kids = childrenOf(tree);
    return homepage ? kids.get(homepage.id) ?? [] : (kids.get('') ?? []).filter((p) => !p.link);
  }, [tree, space, homepage]);

  const actions = canEdit && (
    <div className="docs-home-actions">
      {admin ? (
        <Menu label={<>Confluence <Icon name="chevron" /></>} aria="Bring in Confluence">
          {(close) => (
            <>
              <button onClick={() => (close(), setSyncing(true))}><Icon name="refresh" /> Sync whole spaces</button>
              <button onClick={() => (close(), setImporting(true))}><Icon name="doc" /> Import one page</button>
            </>
          )}
        </Menu>
      ) : (
        <button onClick={() => setImporting(true)}>Import from Confluence</button>
      )}
      <button className="primary" onClick={() => setCreating({ parent: null })}>
        <Icon name="plus" /> Create page
      </button>
    </div>
  );

  const searchBox = (placeholder: string) => (
    <label className="docs-search">
      <Icon name="search" />
      <input placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={placeholder} />
      {query && (
        <button className="icon-button" aria-label="Clear search" onClick={() => setQuery('')}>
          <Icon name="close" />
        </button>
      )}
    </label>
  );

  // The Docs navigation lives in the app's left sidebar, in Planning's place.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('docs-nav')), []);

  const nav = (
      <nav className="docs-side" aria-label={space ? 'Space' : 'Wiki'}>
        {!space ? (
          <HomeSide
            spaces={home?.spaces ?? null}
            search={searchBox(tr('Search all pages'))}
            hits={hits}
            onHit={(n) => (open(n), setQuery(''))}
            onHome={goHome}
            onSpace={openSpace}
          />
        ) : (
          <SpaceSide
            api={api}
            projectKey={key}
            space={spaceInfo ?? { id: space, name: tr(space === 'own' ? project.name : 'Space'), key: '', homepage: null, pages: 0, starred: false, confluence: space !== 'own' }}
            shortcuts={spaceHome?.space.id === space ? spaceHome.shortcuts : []}
            onShortcuts={(shortcuts) => setSpaceHome((h) => (h ? { ...h, shortcuts } : h))}
            canEdit={canEdit}
            onHome={goHome}
            onSpaceHome={() => (spaceInfo ? openSpace(spaceInfo) : goHome())}
            onStar={(on) => spaceInfo && star(spaceInfo, on)}
            onOpenPage={(n) => open(n)}
            onError={setError}
            onCreate={() => setCreating({ parent: homepage?.number ?? null })}
          >
            {tree ? (
              <ContentTree tree={tree} roots={roots} spaceOf={spaceOf} space={space} current={current} onOpen={(n) => open(n)}>
                <PageTree
                  api={api}
                  projectKey={key}
                  tree={tree}
                  roots={roots}
                  rootParent={homepage?.number ?? null}
                  current={current}
                  canEdit={canEdit}
                  onOpen={(n) => open(n)}
                  onCreate={(parent) => setCreating({ parent })}
                  onMoved={setTree}
                  onError={setError}
                  opened={opened}
                  setOpened={setOpened}
                />
              </ContentTree>
            ) : (
              <p className="meta docs-loading">Loading pages…</p>
            )}
          </SpaceSide>
        )}
      </nav>
  );

  return (
    <div className={`docs ${slot ? 'docs-in-shell' : ''}`}>
      {slot ? createPortal(nav, slot) : nav}

      <section className="docs-main">
        {error && <p className="error" role="alert">{error}</p>}
        {!current && !picked && (
          <ForYou api={api} project={project} home={home} actions={actions} onOpen={(n) => open(n)} onSpace={openSpace} onStar={star} />
        )}
        {!current && picked && picked !== 'own' && <p className="meta">This space has no pages yet. Sync it again from Confluence to bring them in.</p>}
        {!current && picked === 'own' && tree && (
          <SpaceHome
            api={api}
            project={project}
            tree={tree}
            canEdit={canEdit}
            onOpen={(n) => open(n)}
            onCreate={() => setCreating({ parent: null })}
            onImport={() => setImporting(true)}
            onSync={() => setSyncing(true)}
            onSynced={() => void loadTree()}
          />
        )}
        {current && page && page.number === current && mode === 'view' && (
          <PageView
            onOpenDoc={onOpenDoc}
            api={api}
            project={project}
            page={page}
            tree={tree ?? []}
            canEdit={canEdit}
            quick={spaceHome && spaceHome.space.id === space && spaceHome.space.homepage === page.number ? spaceHome.quick : null}
            onOpenItem={onOpen}
            onOpenPage={(n) => (n ? open(n) : spaceInfo ? openSpace(spaceInfo) : goHome())}
            onHome={goHome}
            onEdit={() => setMode('edit')}
            onHistory={() => setMode('history')}
            onCreateChild={() => setCreating({ parent: page.number })}
            onSaved={saved}
            onDeleted={() => (open(page.breadcrumbs.at(-1)?.number ?? null), void loadTree())}
          />
        )}
        {current && page && page.number === current && mode === 'edit' && (
          <PageEditor
            api={api}
            projectKey={key}
            page={page}
            onDone={(p) => {
              if (p) saved(p);
              setMode('view');
            }}
          />
        )}
        {current && page && page.number === current && mode === 'history' && (
          <History api={api} projectKey={key} page={page} canEdit={canEdit} onBack={() => setMode('view')} onRestored={(p) => (saved(p), setMode('view'))} />
        )}
      </section>

      {creating && (
        <CreatePage
          api={api}
          projectKey={key}
          parent={creating.parent}
          tree={tree ?? []}
          onClose={() => setCreating(null)}
          onCreated={(p) => {
            setCreating(null);
            void loadTree();
            open(p.number, 'edit');
          }}
        />
      )}
      {syncing && (
        <ConfluenceSync
          api={api}
          project={project}
          onClose={() => setSyncing(false)}
          onChanged={() => (void loadTree(), void loadHome())}
          onOpenPage={(n) => (setSyncing(false), open(n))}
        />
      )}
      {importing && (
        <ImportConfluence
          api={api}
          projectKey={key}
          onClose={() => setImporting(false)}
          onImported={(p) => {
            setImporting(false);
            void loadTree();
            open(p.number);
          }}
        />
      )}
    </div>
  );
}

// ---- For you ----

const spaceMark = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '·';
/** A steady colour per space, so a space looks the same everywhere. */
const SPACE_HUES = [204, 152, 268, 24, 340, 46, 186, 228];
const spaceHue = (id: string) => SPACE_HUES[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % SPACE_HUES.length];

/** A synced space's home page goes by its space's name, as in the tree. */
const cardName = (c: DocCard) => (!c.parent_id && c.space !== 'own' ? c.space_name : c.title);

function SpaceMark({ space, size = 24 }: { space: { id: string; name: string }; size?: number }) {
  const hue = spaceHue(space.id);
  return (
    <span className="docs-mark" style={{ width: size, height: size, background: `light-dark(hsl(${hue} 70% 92%), hsl(${hue} 35% 28%))`, color: `light-dark(hsl(${hue} 55% 30%), hsl(${hue} 60% 85%))`, fontSize: size * 0.4 }} aria-hidden="true">
      {spaceMark(space.name)}
    </span>
  );
}

function HomeSide({
  spaces, search, hits, onHit, onHome, onSpace,
}: {
  spaces: DocSpace[] | null; search: ReactNode; hits: DocHit[] | null;
  onHit: (n: number) => void; onHome: () => void; onSpace: (s: DocSpace) => void;
}) {
  const starred = (spaces ?? []).filter((s) => s.starred);
  const spaceRow = (s: DocSpace) => (
    <li key={s.id}>
      <button className="docs-side-link" onClick={() => onSpace(s)} title={s.confluence ? `${s.name}: synced from Confluence` : `${s.name}: this project's own pages`}>
        <SpaceMark space={s} size={22} />
        <span className="docs-node-text">{s.name}</span>
        <span className="meta">{s.pages}</span>
      </button>
    </li>
  );
  return (
    <>
      {search}
      {hits ? (
        <ul className="docs-hits">
          {hits.length === 0 && <li className="meta">No pages match.</li>}
          {hits.map((h) => (
            <li key={h.ref}>
              <button onClick={() => onHit(h.number)}>
                <b>{h.emoji && <span className="docs-emoji">{h.emoji}</span>}{h.title}</b>
                {h.snippet && <span className="meta">{highlight(h.snippet)}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <nav className="docs-side-nav" aria-label="Wiki">
          <button className="docs-side-link on" onClick={onHome}><Icon name="user" /> For you</button>
          <h4 className="docs-side-h">Starred spaces</h4>
          {starred.length ? (
            <ul className="docs-side-list">{starred.map(spaceRow)}</ul>
          ) : (
            <p className="meta docs-side-hint">Star a space to follow its changes here.</p>
          )}
          <h4 className="docs-side-h">Spaces</h4>
          {spaces ? <ul className="docs-side-list">{spaces.map(spaceRow)}</ul> : <p className="meta docs-loading">Loading…</p>}
        </nav>
      )}
    </>
  );
}

function ForYou({
  api, project, home, actions, onOpen, onSpace, onStar,
}: {
  api: Api; project: Project; home: DocHome | null; actions: ReactNode;
  onOpen: (n: number) => void; onSpace: (s: DocSpace) => void; onStar: (s: DocSpace, on: boolean) => void;
}) {
  const [tab, setTab] = useState<'following' | 'popular'>('following');
  const [showAll, setShowAll] = useState(false);
  // AI summaries, as they come in; false once the workspace turns out to have no AI set up.
  const [summaries, setSummaries] = useState<Map<number, string>>(() => new Map());
  const [ai, setAi] = useState(true);
  const feed = home ? (tab === 'following' ? home.following : home.popular) : [];

  useEffect(() => {
    if (!ai) return;
    const due = feed.filter((c) => !c.summary && !summaries.has(c.number) && c.excerpt.length > 60).slice(0, 10).map((c) => c.number);
    if (!due.length) return;
    let live = true;
    api.docSummaries(project.key, due).then(
      (rows) => live && setSummaries((m) => new Map([...m, ...rows.map((r) => [r.number, r.summary] as const)])),
      () => live && setAi(false),
    );
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, ai, api, project.key]);

  if (!home) return <p className="meta">Loading…</p>;
  const summaryOf = (c: DocCard) => c.summary ?? summaries.get(c.number) ?? null;
  const anyAi = feed.some((c) => summaryOf(c));
  const recent = showAll ? home.recent : home.recent.slice(0, 5);
  const unfollowed = home.spaces.filter((s) => !s.starred && s.pages > 0);

  return (
    <div className="docs-foryou">
      <header className="docs-home-head">
        <div>
          <h1>For you</h1>
          <p className="meta">What you read lately and what changed in the spaces you follow.</p>
        </div>
        {actions}
      </header>

      <section className="docs-fy-recent" aria-label="Recently viewed">
        <div className="docs-fy-bar">
          <h2 className="docs-h">Recently viewed</h2>
          {home.recent.length > 5 && <button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : 'View all'}</button>}
        </div>
        {home.recent.length === 0 ? (
          <p className="meta docs-fy-empty">Pages you open show here, so you can get back to them in a click.</p>
        ) : (
          <ul className="docs-fy-list">
            {recent.map((c) => (
              <li key={c.number}>
                <button onClick={() => onOpen(c.number)}>
                  <span className="docs-emoji big">{c.emoji || <Icon name="doc" />}</span>
                  <span className="docs-recent-text">
                    <b>{cardName(c)}</b>
                    <span className="meta">{cardName(c) === c.title ? 'Page' : 'Space home'} · {c.space_name}</span>
                  </span>
                  <span className="meta docs-fy-when">You viewed {ago(c.viewed_at ?? c.updated_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Discover what's happening">
        <div className="docs-fy-bar">
          <h2 className="docs-h">Discover what’s happening</h2>
          <div className="docs-tabs" role="tablist" aria-label="Feed">
            <button role="tab" aria-selected={tab === 'following'} className={tab === 'following' ? 'on' : ''} onClick={() => setTab('following')}>Following</button>
            <button role="tab" aria-selected={tab === 'popular'} className={tab === 'popular' ? 'on' : ''} onClick={() => setTab('popular')}>Popular</button>
          </div>
          {anyAi && <span className="meta docs-fy-ai"><Icon name="sparkle" /> Summaries use AI. Verify results.</span>}
        </div>
        {tab === 'following' && home.followingAll && feed.length > 0 && (
          <p className="meta docs-fy-note">You don’t follow a space yet, so this shows changes in every space. Star a space to narrow it.</p>
        )}
        {feed.length === 0 ? (
          <p className="meta docs-fy-empty">
            {tab === 'popular' ? 'Pages people open in the last 30 days show here.' : 'Changes to pages in the spaces you follow show here.'}
          </p>
        ) : (
          <ul className="docs-feed">
            {feed.map((c) => {
              const summary = summaryOf(c);
              return (
                <li key={c.number}>
                  <article className="docs-card">
                    <div className="docs-card-who">
                      <span className="avatar small" aria-hidden="true">{who(c.updated_by).slice(0, 1).toUpperCase()}</span>
                      <span><b>{who(c.updated_by)}</b> {c.version > 1 ? 'updated' : 'created'} · {new Date(c.updated_at).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                      {tab === 'popular' && c.viewers ? <span className="meta"> · <Icon name="eye" /> {c.viewers} {c.viewers === 1 ? 'reader' : 'readers'}</span> : null}
                    </div>
                    <button className="docs-card-title" onClick={() => onOpen(c.number)}>
                      <span className="docs-emoji">{c.emoji || <Icon name="doc" />}</span> {cardName(c)}
                    </button>
                    <div className="meta docs-card-where">
                      {c.owner ? <>Owned by {c.owner} • </> : null}{c.space_name}
                      {c.status !== 'draft' && <span className={`docs-status ${c.status}`}>{STATUS_LABEL[c.status]}</span>}
                    </div>
                    {(summary || c.excerpt) && (
                      <p className={`docs-card-text ${summary ? 'ai' : ''}`}>
                        {summary && <Icon name="sparkle" />}
                        {summary ?? c.excerpt}
                      </p>
                    )}
                    <div className="meta docs-card-foot">
                      <Icon name="chat" /> {c.comments}
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {unfollowed.length > 0 && (
        <section aria-label="Improve your feed">
          <h2 className="docs-h">Improve your feed</h2>
          <p className="meta">Follow spaces to see their changes under Following.</p>
          <ul className="docs-suggest">
            {unfollowed.slice(0, 6).map((s) => (
              <li key={s.id}>
                <button className="docs-suggest-open" onClick={() => onSpace(s)}>
                  <SpaceMark space={s} size={32} />
                  <span>
                    <b>{s.name}</b>
                    <span className="meta">{s.pages} page{s.pages === 1 ? '' : 's'}{s.confluence ? ' · Confluence' : ''}</span>
                  </span>
                </button>
                <button onClick={() => onStar(s, true)}><Icon name="star" /> Follow</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---- a space's sidebar ----

function SpaceSide({
  api, projectKey, space, shortcuts, onShortcuts, canEdit, onHome, onSpaceHome, onStar, onOpenPage, onError, onCreate, children,
}: {
  api: Api; projectKey: string; space: DocSpace; shortcuts: DocShortcut[]; onShortcuts: (s: DocShortcut[]) => void; canEdit: boolean;
  onHome: () => void; onSpaceHome: () => void; onStar: (on: boolean) => void; onOpenPage: (n: number) => void;
  onError: (m: string) => void; onCreate: () => void; children: ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const add = async () => {
    try {
      onShortcuts(await api.addDocShortcut(projectKey, space.id, { title, url }));
      setAdding(false);
      setTitle('');
      setUrl('');
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const remove = async (s: DocShortcut) => {
    try {
      onShortcuts(await api.removeDocShortcut(projectKey, space.id, s.id));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <>
      <button className="docs-back link" onClick={onHome}><Icon name="arrow" className="flip" /> For you</button>
      <div className="docs-side-head">
        <button className="docs-space" onClick={onSpaceHome} title={`${space.name} home`}>
          <SpaceMark space={space} size={32} />
          <span>
            <b>{space.name}</b>
            <span className="meta">{space.confluence ? `Confluence space${space.key ? ` · ${space.key}` : ''}` : `${projectKey} pages`}</span>
          </span>
        </button>
        <button
          className={`icon-button docs-star ${space.starred ? 'on' : ''}`}
          aria-pressed={space.starred}
          aria-label={space.starred ? `Unstar ${space.name}` : `Star ${space.name}`}
          title={space.starred ? 'Starred: its changes show under Following' : 'Star this space to follow its changes'}
          onClick={() => onStar(!space.starred)}
        >
          <Icon name="star" />
        </button>
      </div>

      <section className="docs-side-sec" aria-label="Shortcuts">
        <div className="docs-side-h">
          <span>Shortcuts</span>
          {canEdit && (
            <button className="icon-button" aria-label="Add a shortcut" title="Add a shortcut" onClick={() => setAdding(!adding)}>
              <Icon name="plus" />
            </button>
          )}
        </div>
        {adding && (
          <form className="docs-shortcut-form" onSubmit={(e) => (e.preventDefault(), void add())}>
            <input placeholder="Name" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Shortcut name" />
            <input placeholder={`https://… or ${projectKey}-DOC-12`} value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Shortcut link" required />
            <div>
              <button type="button" onClick={() => setAdding(false)}>Cancel</button>
              <button className="primary" disabled={!url.trim()}>Add</button>
            </div>
          </form>
        )}
        {shortcuts.length === 0 && !adding && <p className="meta docs-side-hint">Links the team uses a lot: a dashboard, a runbook, a board.</p>}
        <ul className="docs-side-list">
          {shortcuts.map((s) => {
            const page = /-DOC-(\d+)$/i.exec(s.url);
            return (
              <li key={s.id} className="docs-shortcut">
                {page && !/^https?:/i.test(s.url) ? (
                  <button className="docs-side-link" onClick={() => onOpenPage(Number(page[1]))}><Icon name="doc" /> <span className="docs-node-text">{s.title}</span></button>
                ) : (
                  <a className="docs-side-link" href={s.url} target="_blank" rel="noreferrer noopener"><Icon name="open" /> <span className="docs-node-text">{s.title}</span></a>
                )}
                {canEdit && (
                  <button className="docs-node-add" aria-label={`Remove shortcut ${s.title}`} title="Remove" onClick={() => remove(s)}>
                    <Icon name="close" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="docs-side-sec" aria-label="Content">
        <div className="docs-side-h">
          <span>Content</span>
          {canEdit && (
            <button className="icon-button" aria-label="Create a page in this space" title="Create a page in this space" onClick={onCreate}>
              <Icon name="plus" />
            </button>
          )}
        </div>
        {children}
      </section>
    </>
  );
}

/** A space's tree, with a filter by title that lists the matching pages of the space. */
function ContentTree({
  tree, roots, spaceOf, space, current, onOpen, children,
}: {
  tree: DocNode[]; roots: DocNode[]; spaceOf: Map<number, string>; space: string; current: number | null;
  onOpen: (n: number) => void; children: ReactNode;
}) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const matches = q ? tree.filter((p) => spaceOf.get(p.number) === space && p.title.toLowerCase().includes(q)).slice(0, 100) : [];
  return (
    <>
      <label className="docs-search small">
        <Icon name="filter" />
        <input placeholder="Search by title" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search by title" />
        {filter && (
          <button className="icon-button" aria-label="Clear filter" onClick={() => setFilter('')}>
            <Icon name="close" />
          </button>
        )}
      </label>
      {q ? (
        <ul className="docs-tree">
          {matches.length === 0 && <li className="meta docs-loading">No page titles match.</li>}
          {matches.map((p) => (
            <li key={p.id}>
              <div className={`docs-node ${p.number === current ? 'on' : ''}`} style={{ paddingLeft: 6 }}>
                <button className="docs-node-title" onClick={() => onOpen(p.number)}>
                  <span className="docs-emoji">{p.emoji || <Icon name="doc" />}</span>
                  <span className="docs-node-text">{p.title}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : roots.length === 0 ? (
        <p className="meta docs-loading">No pages yet.</p>
      ) : (
        children
      )}
    </>
  );
}

/** «word» marks from the server's search snippet, as <mark>. */
function highlight(snippet: string): ReactNode[] {
  return snippet.replace(/\s+/g, ' ').split(/(«[^»]*»)/).map((part, i) => (part.startsWith('«') ? <mark key={i}>{part.slice(1, -1)}</mark> : part));
}

// ---- the page tree ----

function PageTree({
  api, projectKey, tree, roots, rootParent, current, canEdit, onOpen, onCreate, onMoved, onError, opened, setOpened,
}: {
  /** The pages at the top of this tree, and the page they hang under (null for the top level). */
  roots: DocNode[];
  rootParent: number | null;
  opened: Set<string>;
  setOpened: (f: (o: Set<string>) => Set<string>) => void;
  api: Api;
  projectKey: string;
  tree: DocNode[];
  current: number | null;
  canEdit: boolean;
  onOpen: (n: number) => void;
  onCreate: (parent: number) => void;
  onMoved: (tree: DocNode[]) => void;
  onError: (m: string) => void;
}) {
  const kids = useMemo(() => childrenOf(tree), [tree]);
  const byId = useMemo(() => new Map(tree.map((p) => [p.id, p])), [tree]);
  const [drag, setDrag] = useState<DocNode | null>(null);
  const [over, setOver] = useState<{ id: string; where: 'before' | 'inside' } | null>(null);

  const toggle = (id: string) => setOpened((o) => {
    const next = new Set(o);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const drop = async (target: DocNode | null, where: 'before' | 'inside') => {
    const moving = drag;
    setDrag(null);
    setOver(null);
    if (!moving || moving.id === target?.id) return;
    const parent = !target ? rootParent : where === 'inside' ? target.number : target.parent_id ? byId.get(target.parent_id)?.number ?? null : null;
    try {
      onMoved(await api.moveDoc(projectKey, moving.number, { parent, before: where === 'before' && target ? target.number : null }));
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const row = (p: DocNode, depth: number): ReactNode => {
    const children = kids.get(p.id) ?? [];
    const isClosed = !opened.has(p.id);
    return (
      <li key={p.id} role="treeitem" aria-expanded={children.length ? !isClosed : undefined} aria-selected={p.number === current}>
        <div
          className={`docs-node ${p.number === current ? 'on' : ''} ${over?.id === p.id ? `drop-${over.where}` : ''} ${drag?.id === p.id ? 'dragging' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={canEdit}
          onDragStart={(e) => (setDrag(p), e.dataTransfer.setData('text/plain', p.ref), (e.dataTransfer.effectAllowed = 'move'))}
          onDragEnd={() => (setDrag(null), setOver(null))}
          onDragOver={(e: DragEvent) => {
            if (!drag) return;
            e.preventDefault();
            const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const where = e.clientY - box.top < box.height * 0.3 ? 'before' : 'inside';
            if (over?.id !== p.id || over.where !== where) setOver({ id: p.id, where });
          }}
          onDragLeave={() => over?.id === p.id && setOver(null)}
          onDrop={(e) => (e.preventDefault(), drop(p, over?.where ?? 'inside'))}
        >
          {children.length ? (
            <button className="docs-twist" aria-label={isClosed ? `Show pages under ${nameOf(p)}` : `Hide pages under ${nameOf(p)}`} onClick={() => toggle(p.id)}>
              <Icon name="chevron" className={isClosed ? 'closed' : ''} />
            </button>
          ) : (
            <span className="docs-twist" />
          )}
          <button
            className="docs-node-title"
            onClick={() => onOpen(p.number)}
            title={nameOf(p) === p.title ? p.title : `${p.space}: the home page of this Confluence space (“${p.title}”)`}
          >
            <span className="docs-emoji">{p.emoji || <Icon name="doc" />}</span>
            <span className="docs-node-text">{nameOf(p)}</span>
            {p.status === 'draft' && <span className="docs-dot" title="Draft" />}
          </button>
          {canEdit && (
            <button className="docs-node-add" aria-label={`Add a page under ${nameOf(p)}`} title="Add a page under this one" onClick={() => onCreate(p.number)}>
              <Icon name="plus" />
            </button>
          )}
        </div>
        {children.length > 0 && !isClosed && <ul role="group">{children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };

  const top = roots;
  return (
    <>
      <ul className="docs-tree" role="tree" aria-label="Pages in this space">
        {top.map((p) => row(p, 0))}
      </ul>
      {top.length === 0 && <p className="meta docs-loading">No pages yet.</p>}
      {canEdit && drag && (
        <div
          className={`docs-root-drop ${over?.id === '' ? 'on' : ''}`}
          onDragOver={(e) => (e.preventDefault(), over?.id !== '' && setOver({ id: '', where: 'inside' }))}
          onDrop={(e) => (e.preventDefault(), drop(null, 'inside'))}
        >
          Drop here to move to the top of the space
        </div>
      )}
    </>
  );
}

// ---- space home ----

function SpaceHome({
  api, project, tree, canEdit, onOpen, onCreate, onImport, onSync, onSynced,
}: {
  api: Api; project: Project; tree: DocNode[]; canEdit: boolean;
  onOpen: (n: number) => void; onCreate: () => void; onImport: () => void; onSync: () => void; onSynced: () => void;
}) {
  const admin = can(project, 'administer');
  const [recent, setRecent] = useState<(DocNode & { version: number; expired: boolean })[]>([]);
  useEffect(() => void api.docRecent(project.key).then(setRecent, () => setRecent([])), [api, project.key, tree.length]);
  const drafts = tree.filter((p) => p.status === 'draft').length;
  const verified = tree.filter((p) => p.status === 'verified').length;
  const expired = recent.filter((p) => p.expired);

  return (
    <div className="docs-home">
      <header className="docs-home-head">
        <div>
          <h1>{project.name} wiki</h1>
          <p className="meta">
            Specs, test plans, runbooks and decisions, linked live to {project.key}'s work. Mention <code>{project.key}-12</code> and it shows
            its current status; write a checklist and turn it into work items.
          </p>
        </div>
        {canEdit && (
          <div className="docs-home-actions">
            {admin ? (
              <Menu label={<>Confluence <Icon name="chevron" /></>} aria="Bring in Confluence">
                {(close) => (
                  <>
                    <button onClick={() => (close(), onSync())}><Icon name="refresh" /> Sync whole spaces</button>
                    <button onClick={() => (close(), onImport())}><Icon name="doc" /> Import one page</button>
                  </>
                )}
              </Menu>
            ) : (
              <button onClick={onImport}>Import from Confluence</button>
            )}
            <button className="primary" onClick={onCreate}>
              <Icon name="plus" /> Create page
            </button>
          </div>
        )}
      </header>

      <ConfluenceStrip key={tree.length} api={api} project={project} onManage={admin ? onSync : undefined} onOpen={onOpen} onSynced={onSynced} />

      {tree.length === 0 ? (
        <div className="docs-empty">
          <span className="empty-icon"><Icon name="doc" /></span>
          <h3>Start this space</h3>
          <p className="meta">Pick a template to begin: product requirements, a test plan, release notes that fill themselves in, or meeting notes.</p>
          {canEdit && <button className="primary" onClick={onCreate}>Create the first page</button>}
        </div>
      ) : (
        <>
          <div className="docs-stats">
            <div><b>{tree.length}</b><span>pages</span></div>
            <div><b>{verified}</b><span>verified</span></div>
            <div><b>{drafts}</b><span>drafts</span></div>
            <div className={expired.length ? 'warn' : ''}><b>{expired.length}</b><span>need checking</span></div>
          </div>
          <h2 className="docs-h">Recently updated</h2>
          <ul className="docs-recent">
            {recent.map((p) => (
              <li key={p.id}>
                <button onClick={() => onOpen(p.number)}>
                  <span className="docs-emoji big">{p.emoji || <Icon name="doc" />}</span>
                  <span className="docs-recent-text">
                    <b>{nameOf(p)}</b>
                    <span className="meta">
                      {p.space && nameOf(p) === p.title && <>{p.space} · </>}
                      {who(p.updated_by)} edited {ago(p.updated_at)} · v{p.version}
                    </span>
                  </span>
                  <span className={`docs-status ${p.expired ? 'expired' : p.status}`}>{p.expired ? 'Check again' : STATUS_LABEL[p.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ---- live pieces inside a page ----

/** A mention of an item, case or page, with what it is now. */
function RefChip({ r, refText, onOpenItem, onOpenPage }: { r?: DocRef; refText: string; onOpenItem: (ref: string) => void; onOpenPage: (n: number) => void }) {
  if (!r) return <span className="doc-ref unknown" title="Not found, or in a project you can't see">{refText}</span>;
  const tone = r.kind === 'item' ? `st-${r.status}` : r.kind === 'case' ? `res-${r.status ?? 'none'}` : `pg-${r.status}`;
  const label = tr(r.kind === 'item' ? r.state ?? STAGE_LABEL[r.status ?? ''] ?? r.status : r.kind === 'case' ? (r.status ? r.status : 'not run') : STATUS_LABEL[r.status as DocStatus]);
  const go = () => (r.kind === 'page' ? onOpenPage(docNumber(r.ref)) : r.kind === 'item' ? onOpenItem(r.ref) : undefined);
  return (
    <button
      className={`doc-ref ${r.kind} ${r.kind === 'item' && r.status === 'done' ? 'is-done' : ''}`}
      onClick={go}
      disabled={r.kind === 'case'}
      title={`${r.ref} ${r.title}${r.assignee ? ` · ${r.assignee}` : ''}`}
    >
      {r.kind === 'item' && <Icon name={r.type === 'bug' ? 'bug' : r.type === 'epic' ? 'epic' : r.type === 'task' ? 'task' : 'story'} />}
      {r.kind === 'case' && <Icon name="runs" />}
      {r.kind === 'page' && <Icon name="doc" />}
      <span className="doc-ref-key">{r.ref}</span>
      <span className="doc-ref-title">{r.title}</span>
      <span className={`doc-ref-state ${tone}`}>{label}</span>
    </button>
  );
}

/** A ```tql block: the items a search finds now. */
function TqlBlock({ api, query, onOpenItem }: { api: Api; query: string; onOpenItem: (ref: string) => void }) {
  const [res, setRes] = useState<{ total: number; items: SearchHit[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setError('');
    api.search(query.trim()).then((r) => live && setRes(r), (e) => live && setError(e.message));
    return () => void (live = false);
  }, [api, query]);
  return (
    <figure className="doc-live">
      <figcaption>
        <Icon name="filter" /> <code>{query.trim()}</code>
        <span className="spacer" />
        {res && <span className="meta">{res.total} item{res.total === 1 ? '' : 's'} · live</span>}
      </figcaption>
      {error ? (
        <p className="error">{error}</p>
      ) : !res ? (
        <p className="meta doc-live-empty">Loading…</p>
      ) : res.items.length === 0 ? (
        <p className="meta doc-live-empty">Nothing matches right now.</p>
      ) : (
        <table className="doc-live-table">
          <thead>
            <tr><th>Key</th><th>Summary</th><th>Status</th><th>Assignee</th></tr>
          </thead>
          <tbody>
            {res.items.slice(0, 50).map((i) => (
              <tr key={i.ref}>
                <td><button className="link mono" onClick={() => onOpenItem(i.ref)}>{i.ref}</button></td>
                <td className={i.status === 'done' ? 'is-done' : ''}><Icon name={i.type === 'bug' ? 'bug' : i.type} /> {i.title}</td>
                <td><span className={`doc-ref-state st-${i.status}`}>{i.state ?? STAGE_LABEL[i.status]}</span></td>
                <td className="meta">{i.assignee?.replace(/@.*/, '') ?? 'Unassigned'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {res && res.total > 50 && <p className="meta doc-live-empty">Showing 50 of {res.total}.</p>}
    </figure>
  );
}

/** A ```release block: a release's readiness, scored now. */
function ReleaseBlock({ api, projectKey, name }: { api: Api; projectKey: string; name: string }) {
  const [state, setState] = useState<{ release: ReleaseRow; readiness: Readiness } | null | 'missing'>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.releases(projectKey).then(async (rows) => {
      const release = rows.find((r) => r.name.toLowerCase() === name.trim().toLowerCase());
      if (!release) return live && setState('missing');
      const readiness = await api.readiness(release.id);
      if (live) setState({ release, readiness });
    }).catch((e) => live && setError(e.message));
    return () => void (live = false);
  }, [api, projectKey, name]);
  if (error) return <p className="error">{error}</p>;
  if (state === 'missing') return <p className="doc-live doc-live-empty meta">No release named “{name.trim()}” in {projectKey} yet.</p>;
  if (!state) return <p className="doc-live doc-live-empty meta">Scoring {name.trim()}…</p>;
  const { release, readiness } = state;
  const p = release.progress;
  return (
    <figure className={`doc-live doc-release ${readiness.verdict}`}>
      <ScoreRing score={readiness.score} verdict={readiness.verdict} />
      <div>
        <b>
          Release {release.name} · <span className={`verdict ${readiness.verdict}`}>{readiness.verdict === 'go' ? 'Ready to ship' : 'Not ready'}</span>
        </b>
        <span className="meta">
          {p.done} of {p.total} work items done · coverage {Math.round(readiness.coverage * 100)}% · pass rate {Math.round(readiness.passRate * 100)}%
          {release.release_date && ` · due ${release.release_date}`}
        </span>
        {readiness.reasons.length > 0 && (
          <ul>{readiness.reasons.slice(0, 4).map((r) => <li key={r}>{r}</li>)}</ul>
        )}
      </div>
    </figure>
  );
}

export function useHooks(
  api: Api, projectKey: string, refs: DocRef[], tree: DocNode[], onOpenItem: (ref: string) => void, onOpenPage: (n: number) => void,
  onToggleTask?: (line: number, done: boolean) => void, links?: Record<string, LinkTarget>, onOpenDoc?: (ref: string) => void,
): MarkdownHooks {
  return useMemo(() => {
    const byRef = new Map(refs.map((r) => [r.ref, r]));
    const byTitle = new Map(tree.map((p) => [p.title.toLowerCase(), p]));
    return {
      renderRef: (ref, k) =>
        /-RUN-\d+$/.test(ref) ? <code key={k}>{ref}</code> : <RefChip key={k} r={byRef.get(ref)} refText={ref} onOpenItem={onOpenItem} onOpenPage={onOpenPage} />,
      renderPageLink: (title, label, k) => {
        const p = byTitle.get(title.toLowerCase());
        return p ? (
          <button key={k} className="doc-page-link" onClick={() => onOpenPage(p.number)}>{p.emoji} {label}</button>
        ) : (
          <span key={k} className="doc-page-link missing" title="No page with this title yet">{label}</span>
        );
      },
      renderBlock: (lang, text, k) =>
        lang === 'tql' ? <TqlBlock key={k} api={api} query={text} onOpenItem={onOpenItem} />
          : lang === 'release' ? <ReleaseBlock key={k} api={api} projectKey={projectKey} name={text} />
          : null,
      renderAttachment: (id, label, image, k) =>
        image ? <AttachmentImage key={k} api={api} id={id} alt={label} /> : <AttachmentLink key={k} api={api} id={id} label={label} />,
      onToggleTask,
      linkTarget: links ? (href) => links[href.split('#')[0]] : undefined,
      renderTarget: (t, label, k) => {
        if (t.kind === 'file') return <AttachmentLink key={k} api={api} id={t.ref} label={t.title} />;
        const open = () => {
          if (t.kind === 'item') onOpenItem(t.ref);
          else if (t.ref.startsWith(`${projectKey}-DOC-`)) onOpenPage(docNumber(t.ref));
          else onOpenDoc?.(t.ref);
        };
        return (
          <a
            key={k}
            href={`#${t.ref}`}
            className={`doc-trace-link ${t.kind}`}
            title={`${t.ref} ${t.title} (opens in Trace)`}
            onClick={(e) => (e.preventDefault(), open())}
          >
            {label ?? <><Icon name={t.kind === 'item' ? 'story' : 'doc'} /> {t.kind === 'item' ? `${t.ref} ${t.title}` : t.title}</>}
          </a>
        );
      },
    };
  }, [api, projectKey, refs, tree, onOpenItem, onOpenPage, onToggleTask, links, onOpenDoc]);
}

// ---- reading a page ----

function PageView({
  api, project, page, tree, canEdit, quick, onOpenItem, onOpenPage, onOpenDoc, onHome, onEdit, onHistory, onCreateChild, onSaved, onDeleted,
}: {
  api: Api; project: Project; page: DocPage; tree: DocNode[]; canEdit: boolean;
  /** On a space's home page: every page of the space, for Quick navigation. */
  quick: DocSpaceHome['quick'] | null;
  onHome: () => void;
  onOpenItem: (ref: string) => void; onOpenPage: (n: number) => void; onEdit: () => void; onHistory: () => void;
  onCreateChild: () => void; onSaved: (p: DocPage) => void; onDeleted: () => void;
  /** Opens a page in another project, such as SHOP-DOC-3. */
  onOpenDoc?: (ref: string) => void;
}) {
  const key = project.key;
  const [tasks, setTasks] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState('');
  const [selection, setSelection] = useState<{ text: string; x: number; y: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const toc = useMemo(() => (page.content ? docHeadings(page.content) : headings(page.body)).filter((h) => h.level <= 3), [page.body, page.content]);

  const save = async (change: Parameters<Api['saveDoc']>[2]) => {
    setBusy(true);
    try {
      onSaved(await api.saveDoc(key, page.number, change));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Ticking a task on the page saves it straight away, as in Confluence.
  const onToggleTask = useCallback(
    (line: number, done: boolean) => {
      if (!canEdit) return;
      void save({ body: toggleTask(page.body, line, done), baseVersion: page.version, note: tr(done ? 'Ticked a task' : 'Unticked a task') });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.body, page.version, canEdit],
  );
  const hooks = useHooks(api, key, page.refs, tree, onOpenItem, onOpenPage, canEdit ? onToggleTask : undefined, page.links, onOpenDoc);
  // On a structured page a task is found by where it is in the document; the Markdown copy follows.
  const onToggleDocTask = useCallback(
    async (path: number[], done: boolean) => {
      if (!canEdit || !page.content) return;
      const content = setTask(page.content, path, done);
      const { docToMarkdown } = await import('./editor/markdown');
      void save({ body: docToMarkdown(content), content, baseVersion: page.version, note: tr(done ? 'Ticked a task' : 'Unticked a task') });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.content, page.version, canEdit],
  );

  // Select text in the page to comment on it.
  const onMouseUp = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!text || !sel?.rangeCount || !body.current?.contains(sel.anchorNode)) return setSelection(null);
    const box = sel.getRangeAt(0).getBoundingClientRect();
    const host = body.current.getBoundingClientRect();
    setSelection({ text: text.slice(0, 500), x: box.left - host.left + box.width / 2, y: box.top - host.top });
  };

  const exportMd = () => {
    const blob = new Blob([`# ${page.title}\n\n${page.body}`], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${page.ref} ${page.title}.md`.replace(/[\\/:*?"<>|]+/g, '-');
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const fresh = page.freshness;
  // A synced space's home page shows its space's name first, as the tree does.
  const node = tree.find((t) => t.number === page.number);
  const home = node ? nameOf(node) : page.title;
  // Pages this one links to and pages that link here, each once.
  const connected = useMemo(() => {
    const map = new Map<number, { number: number; title: string; emoji: string; dir: 'in' | 'out' | 'both' }>();
    for (const b of page.backlinks) if (b.project_key === key) map.set(b.number, { number: b.number, title: b.title, emoji: b.emoji, dir: 'in' });
    for (const r of page.refs.filter((x) => x.kind === 'page' && x.ref.startsWith(`${key}-DOC-`))) {
      const n = docNumber(r.ref);
      const had = map.get(n);
      map.set(n, had ? { ...had, dir: 'both' } : { number: n, title: r.title, emoji: tree.find((t) => t.number === n)?.emoji ?? '', dir: 'out' });
    }
    return [...map.values()];
  }, [page.backlinks, page.refs, key, tree]);
  return (
    <article className="doc-page">
      <nav className="doc-crumbs" aria-label="Breadcrumbs">
        <button className="link" onClick={onHome}>Wiki</button>
        {!tree.find((t) => t.number === (page.breadcrumbs[0]?.number ?? page.number))?.link && (
          <span>
            <span className="sep">/</span>
            <button className="link" onClick={() => onOpenPage(0)}>{project.name}</button>
          </span>
        )}
        {page.breadcrumbs.map((b) => (
          <span key={b.number}>
            <span className="sep">/</span>
            <button className="link" onClick={() => onOpenPage(b.number)}>
              {b.emoji} {(() => {
                const node = tree.find((t) => t.number === b.number);
                return node ? nameOf(node) : b.title;
              })()}
            </button>
          </span>
        ))}
      </nav>

      <header className="doc-head">
        <h1>
          {page.emoji && <span className="doc-emoji">{page.emoji}</span>}
          {home && home !== page.title ? (
            <span>
              {home} <span className="doc-home-of">{page.title}</span>
            </span>
          ) : (
            page.title
          )}
        </h1>
        <div className="doc-actions">
          {canEdit && (
            <button className="primary" onClick={onEdit}>
              <Icon name="edit" /> Edit
            </button>
          )}
          {canEdit && page.open_tasks > 0 && (
            <button onClick={() => setTasks(true)} title="Turn the unchecked tasks on this page into work items">
              <Icon name="sparkle" /> Create {page.open_tasks} work item{page.open_tasks === 1 ? '' : 's'}
            </button>
          )}
          <Menu label={<Icon name="more" />} aria="More page actions">
            {(close) => (
              <>
                <button onClick={() => (close(), onHistory())}><Icon name="clock" /> Page history</button>
                {canEdit && <button onClick={() => (close(), onCreateChild())}><Icon name="plus" /> Add a page under this one</button>}
                <button onClick={() => (close(), navigator.clipboard?.writeText(page.ref))}><Icon name="copy" /> Copy {page.ref}</button>
                <button onClick={() => (close(), exportMd())}><Icon name="deploy" /> Export as Markdown</button>
                {canEdit && <button className="danger" onClick={() => (close(), setConfirmDelete(true))}><Icon name="trash" /> Delete</button>}
              </>
            )}
          </Menu>
        </div>
      </header>

      <div className="doc-byline">
        <span className="avatar small" aria-hidden="true">{who(page.updated_by).slice(0, 1).toUpperCase()}</span>
        <span>
          {page.owner ? <>Owned by <b>{page.owner.name}</b> · </> : null}
          Last edited by {who(page.updated_by)} {ago(page.updated_at)} · <button className="link" onClick={onHistory}>v{page.version}</button>
        </span>
        <span className="spacer" />
        {canEdit ? (
          <select
            className={`docs-status-pick ${page.status}`}
            value={page.status}
            disabled={busy}
            aria-label="Page status"
            onChange={(e) => save({ status: e.target.value as DocStatus })}
          >
            <option value="draft">Draft</option>
            <option value="in_review">In review</option>
            <option value="verified">Verified</option>
          </select>
        ) : (
          <span className={`docs-status ${page.status}`}>{STATUS_LABEL[page.status]}</span>
        )}
        {page.status === 'verified' && page.verified_until && !fresh.expired && <span className="meta">until {page.verified_until}</span>}
      </div>

      {page.source === 'confluence' && <SyncedFrom page={page} />}

      {(fresh.changed.length > 0 || fresh.expired) && (
        <div className="doc-fresh" role="status">
          <Icon name="warn" />
          <div>
            <b>{fresh.expired ? 'This page’s verification has run out.' : 'The work on this page has moved on since it was last checked.'}</b>
            {fresh.changed.length > 0 && (
              <ul>
                {fresh.changed.slice(0, 5).map((c) => (
                  <li key={c.ref}>
                    <button className="link mono" onClick={() => onOpenItem(c.ref)}>{c.ref}</button> {c.title} is now <b>{c.state}</b>
                    <span className="meta"> · {ago(c.updated_at)}</span>
                  </li>
                ))}
                {fresh.changed.length > 5 && <li className="meta">and {fresh.changed.length - 5} more</li>}
              </ul>
            )}
          </div>
          {canEdit && (
            <div className="doc-fresh-actions">
              <button onClick={onEdit}>Update the page</button>
              <button onClick={() => save({ status: 'verified' })} disabled={busy}>It’s still right</button>
            </div>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="doc-layout">
        <div className="doc-body" ref={body} onMouseUp={onMouseUp}>
          {page.body.trim() ? (
            page.content ? <DocView doc={page.content} hooks={hooks} onToggleTask={canEdit ? onToggleDocTask : undefined} /> : <Markdown source={page.body} hooks={hooks} />
          ) : (
            <div className="doc-blank meta">
              This page is empty. {canEdit && <button className="link" onClick={onEdit}>Start writing</button>}
            </div>
          )}
          {selection && (
            <button
              className="doc-quote-btn"
              style={{ left: selection.x, top: selection.y }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (setQuote(selection.text), setSelection(null), window.getSelection()?.removeAllRanges())}
            >
              <Icon name="chat" /> Comment
            </button>
          )}
          <PageFiles api={api} projectKey={key} page={page} />
          {page.children.length > 0 && (
            <section className="doc-children">
              <h4>Pages under this one</h4>
              <ul>
                {page.children.map((c) => (
                  <li key={c.id}>
                    <button onClick={() => onOpenPage(c.number)}>
                      <span className="docs-emoji">{c.emoji || <Icon name="doc" />}</span> {c.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Comments api={api} projectKey={key} page={page} quote={quote} onQuoteUsed={() => setQuote('')} />
        </div>

        <aside className="doc-rail">
          {quick && (
            <section className="doc-quick">
              <h4>Quick navigation</h4>
              <p className="meta small">When you create new pages in this space, they’ll appear here automatically.</p>
              {quick.length > 0 && (
                <ul className="doc-quick-list">
                  {quick.map((q) => (
                    <li key={q.number} style={{ marginLeft: Math.min(q.depth, 4) * 14 }}>
                      <button className="link" onClick={() => onOpenPage(q.number)}>{q.emoji ? `${q.emoji} ` : ''}{q.title}</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {toc.length > 1 && (
            <section>
              <h4>On this page</h4>
              <ul className="doc-toc">
                {toc.map((h) => (
                  <li key={h.id} style={{ paddingLeft: (h.level - 1) * 10 }}>
                    <a href={`#${h.id}`} onClick={(e) => (e.preventDefault(), document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))}>
                      {h.text.replace(/[*_`]/g, '')}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h4>Linked work <span className="meta">{page.refs.filter((r) => r.kind !== 'page').length}</span></h4>
            {page.refs.filter((r) => r.kind !== 'page').length === 0 ? (
              <p className="meta small">Mention an item such as <code>{key}-12</code> or a test case such as <code>{key}-TC-3</code> and it shows here, live.</p>
            ) : (
              <ul className="doc-linked">
                {page.refs.filter((r) => r.kind !== 'page').map((r) => (
                  <li key={r.ref}>
                    <button className="link mono" disabled={r.kind === 'case'} onClick={() => onOpenItem(r.ref)}>{r.ref}</button>
                    <span className="doc-linked-title">{r.title}</span>
                    <span className={`doc-ref-state ${r.kind === 'item' ? `st-${r.status}` : `res-${r.status ?? 'none'}`}`}>
                      {r.kind === 'item' ? r.state ?? STAGE_LABEL[r.status ?? ''] : r.status ?? 'not run'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {connected.length > 0 && (
            <section>
              <h4>Connected pages</h4>
              <ul className="doc-linked">
                {connected.map((c) => (
                  <li key={c.number}>
                    <span className="meta" title={c.dir === 'both' ? 'Links both ways' : c.dir === 'in' ? 'Links to this page' : 'This page links to it'}>
                      {c.dir === 'both' ? '↔' : c.dir === 'in' ? '←' : '→'}
                    </span>
                    <button className="link" onClick={() => onOpenPage(c.number)}>{c.emoji} {c.title}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {tasks && (
        <TasksDialog
          api={api}
          projectKey={key}
          page={page}
          onClose={() => setTasks(false)}
          onDone={(p) => (onSaved(p), setTasks(false))}
        />
      )}
      {confirmDelete && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setConfirmDelete(false)}>
          <div className="modal" role="dialog" aria-label="Delete page">
            <h2>Delete “{page.title}”?</h2>
            <p>
              The page and its history are deleted.
              {page.children.length > 0 && ` Its ${page.children.length} page${page.children.length === 1 ? '' : 's'} move up a level, so nothing under it is lost.`}
            </p>
            <div className="modal-actions">
              <button onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button
                className="danger-solid"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.deleteDoc(key, page.number);
                    onDeleted();
                  } catch (e) {
                    setError((e as Error).message);
                    setConfirmDelete(false);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Delete page
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

/** A menu under a button that closes on a pick, a click outside or Escape. */
function Menu({ label, aria, children }: { label: ReactNode; aria: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="doc-menu" ref={box}>
      <button aria-label={aria} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && <div className="menu-pop doc-menu-pop" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

// ---- comments ----

function Comments({ api, projectKey, page, quote, onQuoteUsed }: { api: Api; projectKey: string; page: DocPage; quote: string; onQuoteUsed: () => void }) {
  const [list, setList] = useState<DocComment[]>([]);
  const [text, setText] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => void api.docComments(projectKey, page.number).then(setList, () => setList([])), [api, projectKey, page.number]);
  useEffect(() => {
    if (quote) {
      box.current?.focus();
      box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [quote]);

  const open = list.filter((c) => !c.resolved_at);
  const resolved = list.filter((c) => c.resolved_at);
  const post = async () => {
    if (!text.trim()) return;
    try {
      setList(await api.addDocComment(projectKey, page.number, { body: text, quote }));
      setText('');
      onQuoteUsed();
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const one = (c: DocComment) => (
    <li key={c.id} className={c.resolved_at ? 'resolved' : ''}>
      <span className="avatar small" aria-hidden="true">{(c.author ?? who(c.actor)).slice(0, 1).toUpperCase()}</span>
      <div>
        <div className="doc-comment-head">
          <b>{c.author ?? who(c.actor)}</b> <span className="meta">{ago(c.created_at)}</span>
          <span className="spacer" />
          <button className="link" onClick={async () => setList(await api.resolveDocComment(projectKey, page.number, c.id, !c.resolved_at))}>
            {c.resolved_at ? 'Reopen' : 'Resolve'}
          </button>
        </div>
        {c.quote && <blockquote className="doc-comment-quote">{c.quote}</blockquote>}
        <p>{c.body}</p>
        {c.resolved_at && <p className="meta small">Resolved by {who(c.resolved_by ?? '')} {ago(c.resolved_at)}</p>}
      </div>
    </li>
  );
  return (
    <section className="doc-comments" aria-label="Comments">
      <h4>
        Comments {open.length > 0 && <span className="meta">{open.length} open</span>}
        {resolved.length > 0 && (
          <button className="link" onClick={() => setShowResolved((s) => !s)}>
            {showResolved ? 'Hide' : 'Show'} {resolved.length} resolved
          </button>
        )}
      </h4>
      <ul>
        {open.map(one)}
        {showResolved && resolved.map(one)}
      </ul>
      <div className="doc-comment-new">
        {quote && (
          <blockquote className="doc-comment-quote">
            {quote}
            <button className="icon-button" aria-label="Comment on the whole page instead" onClick={onQuoteUsed}><Icon name="close" /></button>
          </blockquote>
        )}
        <textarea
          ref={box}
          rows={2}
          placeholder={quote ? 'Comment on the quoted text…' : 'Add a comment… (select text on the page to comment on it)'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && post()}
        />
        {text.trim() && (
          <div className="doc-comment-actions">
            <button onClick={() => (setText(''), onQuoteUsed())}>Cancel</button>
            <button className="primary" onClick={post}>Comment</button>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </section>
  );
}

// ---- writing a page ----

interface Snippet {
  id: string;
  label: string;
  hint: string;
  icon: string;
  /** Text to insert; `|` marks where the cursor goes. */
  text: string | ((key: string) => string);
  block?: boolean;
}

const SNIPPETS: Snippet[] = [
  { id: 'h2', label: tr('Heading'), hint: tr('Big section heading'), icon: 'list', text: '## |', block: true },
  { id: 'h3', label: tr('Subheading'), hint: tr('Smaller heading'), icon: 'list', text: '### |', block: true },
  { id: 'task', label: tr('Checklist'), hint: tr('Tasks that can become work items'), icon: 'check', text: '- [ ] |', block: true },
  { id: 'bullet', label: tr('Bulleted list'), hint: '- item', icon: 'list', text: '- |', block: true },
  { id: 'numbered', label: tr('Numbered list'), hint: '1. item', icon: 'list', text: '1. |', block: true },
  { id: 'table', label: tr('Table'), hint: tr('Rows and columns'), icon: 'grid', text: '| Column | Column |\n| --- | --- |\n| | |', block: true },
  { id: 'info', label: tr('Info panel'), hint: tr('Highlighted note'), icon: 'open', text: '> [!INFO]\n> |', block: true },
  { id: 'warning', label: tr('Warning panel'), hint: tr('Something to watch out for'), icon: 'warn', text: '> [!WARNING]\n> |', block: true },
  { id: 'tip', label: tr('Tip panel'), hint: tr('Good advice'), icon: 'good', text: '> [!TIP]\n> |', block: true },
  { id: 'tql', label: tr('Live work item list'), hint: tr('A search that stays current'), icon: 'filter', text: (k) => `\`\`\`tql\nproject = ${k} AND status != done|\n\`\`\``, block: true },
  { id: 'release', label: tr('Release readiness'), hint: tr('Score and verdict, always current'), icon: 'readiness', text: '```release\n|\n```', block: true },
  { id: 'code', label: tr('Code block'), hint: '```', icon: 'terminal', text: '```\n|\n```', block: true },
  { id: 'divider', label: tr('Divider'), hint: '---', icon: 'width', text: '---\n|', block: true },
  { id: 'link', label: tr('Link to a page'), hint: tr('[[Page title]]'), icon: 'doc', text: '[[|]]' },
];

function PageEditor({ api, projectKey, page, onDone }: { api: Api; projectKey: string; page: DocPage; onDone: (p: DocPage | null) => void }) {
  const draftKey = `trace.docDraft.${projectKey}-${page.number}`;
  const stored = useMemo(() => {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) ?? 'null');
      return d && d.base === page.version && (d.title !== page.title || d.body !== page.body) ? d : null;
    } catch {
      return null;
    }
  }, [draftKey, page]);
  // The saved page the edits build on; in the live editor it moves on when a co-editor saves.
  const [saved, setSaved] = useState(page);
  const [title, setTitle] = useState<string>(stored?.title ?? page.title);
  const [emoji, setEmoji] = useState(page.emoji);
  const [text, setText] = useState<string>(stored?.body ?? page.body);
  const [note, setNote] = useState('');
  const [base, setBase] = useState(page.version);
  const [preview, setPreview] = useState(() => localStorage.getItem('trace.docPreview') !== 'off');
  // Visual editing by default; Markdown stays one click away for those who prefer it.
  const [mode, setMode] = useState<'visual' | 'markdown'>(() => (localStorage.getItem('trace.docEditor') === 'markdown' ? 'markdown' : 'visual'));
  const [rev, setRev] = useState(0);
  const visual = useRef<DocEditorHandle>(null);
  // The document the visual editor opens with: the page's own (or the draft's), else its Markdown.
  const [editorDoc, setEditorDoc] = useState<PageContent | null>(stored ? stored.doc ?? null : page.content ?? null);
  // What the visual editor last had, so the page's richer blocks come back if the Markdown wasn't touched.
  const [doc, setDoc] = useState<PageContent | null>(editorDoc);
  const leftVisual = useRef<{ text: string; doc: PageContent } | null>(null);
  const rich = !!doc && needsContent(doc);
  const area = useRef<HTMLTextAreaElement>(null);
  const [slash, setSlash] = useState<{ at: number; filter: string; pick: number } | null>(null);
  // Where the block menu opens: just under the line being typed, worked out from the line count.
  const slashTop = (() => {
    const el = area.current;
    if (!slash || !el) return 40;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 23;
    const lines = text.slice(0, slash.at).split('\n').length;
    return Math.min(Math.max(18 + lines * lineHeight - el.scrollTop + 4, 30), el.clientHeight - 200);
  })();
  const [mention, setMention] = useState(false);
  const [conflict, setConflict] = useState<DocPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tree, setTree] = useState<DocNode[]>([]);
  useEffect(() => void api.docTree(projectKey).then(setTree, () => setTree([])), [api, projectKey]);
  const noop = useCallback(() => undefined, []);
  const hooks = useHooks(api, projectKey, page.refs, tree, noop, noop);
  const contentNow = mode === 'visual' && rich ? doc : null;
  const dirty = title !== saved.title || text !== saved.body || emoji !== saved.emoji
    || (mode === 'visual' && !sameDoc(contentNow, saved.content ?? null));

  // Editing together: in the visual editor everyone on the page shares one live draft. A draft
  // kept in this browser from before comes back first, on its own.
  const [live, setLive] = useState<LiveSession | null>(null);
  const [liveState, setLiveState] = useState<'joining' | 'on' | 'off'>(mode === 'visual' && !stored ? 'joining' : 'off');
  const [liveNote, setLiveNote] = useState('');
  const [joins, setJoins] = useState(0);
  const myName = useRef('');
  const baseline = useRef<(p: DocPage) => DocPage>((p) => p);
  useEffect(() => {
    if (mode !== 'visual' || stored) return setLiveState('off');
    let gone = false;
    let session: LiveSession | null = null;
    setLiveState('joining');
    (async () => {
      const [{ joinLive, seedState, colorFor, normalize }, { markdownToDoc, docToMarkdown }, me] = await Promise.all([
        import('./editor/live'), import('./editor/markdown'), api.me().catch(() => null),
      ]);
      myName.current = me?.account.name || me?.account.email || 'Someone';
      // After a reset the page moved on: start again from what is saved now.
      let latest = joins ? await api.doc(projectKey, page.number) : page;
      const start = async () => {
        const seed = (p: DocPage) => seedState(normalize(p.content ?? markdownToDoc(p.body)), { version: p.version, title: p.title, emoji: p.emoji });
        try {
          await api.startLive(projectKey, page.number, { state: seed(latest), version: latest.version });
        } catch (e) {
          // Someone saved since this page was read.
          latest = await api.doc(projectKey, page.number);
          if ((e as { body?: { version?: number } }).body?.version === undefined) throw e;
          await api.startLive(projectKey, page.number, { state: seed(latest), version: latest.version });
        }
      };
      session = await joinLive({
        pageId: page.id, token: api.liveToken(), start,
        user: { name: myName.current, color: colorFor(me?.account.id ?? myName.current) },
        onReset: () => {
          setLiveNote(tr('Someone saved this page outside the live editor, so it was reopened from their version.'));
          setJoins((n) => n + 1);
        },
      });
      if (gone) return session.destroy();
      // The saved page as the live editor writes it, so an untouched draft is not an unsaved change.
      baseline.current = (p) => ({ ...p, content: normalize(p.content), body: docToMarkdown(normalize(p.content ?? markdownToDoc(p.body))) });
      setSaved(baseline.current(latest));
      setLive(session);
      setLiveState('on');
    })().catch(() => {
      if (gone) return;
      setLiveState('off');
      setLiveNote(tr('Live editing can’t be reached right now, so others won’t see your changes until you save.'));
    });
    return () => {
      gone = true;
      session?.destroy();
      setLive(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- joins once per mode and reset
  }, [mode, joins]);

  // The title, icon and saved version are shared too.
  useEffect(() => {
    if (!live) return;
    const read = () => {
      const m = live.meta;
      if (typeof m.get('title') === 'string') setTitle(m.get('title') as string);
      if (typeof m.get('emoji') === 'string') setEmoji(m.get('emoji') as string);
      const v = m.get('version');
      if (typeof v === 'number' && v > saved.version) {
        // A co-editor saved: what is saved now is the new baseline.
        void api.doc(projectKey, page.number).then((p) => {
          setSaved(baseline.current(p));
          setBase(p.version);
          const by = m.get('savedBy');
          setLiveNote(tr(`${typeof by === 'string' ? by : 'Someone'} saved version ${p.version}. You are still editing together.`));
        }, () => undefined);
      }
    };
    read();
    live.meta.observe(read);
    return () => live.meta.unobserve(read);
  }, [live, saved.version, api, projectKey, page.number]);
  const share = (field: 'title' | 'emoji', value: string) => {
    if (live && live.meta.get(field) !== value) live.meta.set(field, value);
  };

  // Keep unsaved work in this browser, so a closed tab or a crash loses nothing. The live draft keeps it on the server
  // instead, while there is a connection.
  const { online } = useOffline();
  useEffect(() => {
    if (live && online) return localStorage.removeItem(draftKey);
    const t = setTimeout(() => {
      if (title !== page.title || text !== page.body) localStorage.setItem(draftKey, JSON.stringify({ base: page.version, title, body: text, doc: contentNow }));
      else localStorage.removeItem(draftKey);
    }, 400);
    return () => clearTimeout(t);
  }, [draftKey, page, title, text, contentNow, live, online]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty && !live && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, live]);

  const switchMode = (next: 'visual' | 'markdown') => {
    if (next === mode) return;
    if (mode === 'visual') {
      const md = visual.current?.markdown() ?? text;
      const d = visual.current?.doc() ?? null;
      leftVisual.current = d && needsContent(d) ? { text: md, doc: d } : null;
    } else {
      // Back to visual: the richer document if the Markdown is as it was, else the Markdown as written.
      const kept = leftVisual.current?.text === text ? leftVisual.current.doc : null;
      setEditorDoc(kept);
      setDoc(kept);
      setRev((r) => r + 1);
    }
    setMode(next);
    localStorage.setItem('trace.docEditor', next);
  };
  const pages = useMemo(() => tree.filter((p) => p.number !== page.number).map((p) => ({ number: p.number, title: p.title, emoji: p.emoji })), [tree, page.number]);
  const findItems = useCallback((q: string) => api.pickItems(projectKey, q.trim(), 8), [api, projectKey]);

  const save = async (force = false) => {
    // The visual editor writes its Markdown after a short pause; take what it has now.
    const body = mode === 'visual' ? visual.current?.markdown() ?? text : text;
    // The visual editor keeps its document when it holds more than Markdown can; Markdown edits drop it.
    const d = mode === 'visual' ? visual.current?.doc() ?? doc : null;
    const content = mode === 'visual' ? (d && needsContent(d) ? d : null) : undefined;
    setBusy(true);
    setError('');
    try {
      const liveBase = live?.meta.get('version');
      const baseVersion = force ? undefined : typeof liveBase === 'number' ? liveBase : base;
      const done = await api.saveDoc(projectKey, page.number, {
        title, body, content, emoji, note: note.trim() || undefined, baseVersion, ...(live && online ? { live: true } : {}),
      });
      localStorage.removeItem(draftKey);
      // Tell the others what is saved now.
      if (live) live.doc.transact(() => (live.meta.set('version', done.version), live.meta.set('savedBy', myName.current)));
      onDone(done);
    } catch (e) {
      // Someone saved while we were editing: show their version next to ours.
      const latest = await api.doc(projectKey, page.number).catch(() => null);
      if (latest && latest.version !== base) setConflict(latest);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Puts text at the cursor (or replaces the selection); `|` in it marks where the cursor ends up. */
  const insert = (snippet: string, block = false, replaceFrom?: number) => {
    const el = area.current;
    if (!el) return;
    const from = replaceFrom ?? el.selectionStart;
    const to = el.selectionEnd;
    let before = text.slice(0, from);
    const after = text.slice(to);
    if (block && before && !before.endsWith('\n')) before += '\n';
    const [a, b = ''] = snippet.split('|');
    const next = before + a + b + (block && after && !after.startsWith('\n') ? '\n' : '') + after;
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = before.length + a.length;
    });
  };

  /** Wraps the selection in marks, such as ** for bold. */
  const wrap = (mark: string, placeholder: string) => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const picked = text.slice(s, e) || placeholder;
    setText(text.slice(0, s) + mark + picked + mark + text.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = s + mark.length;
      el.selectionEnd = s + mark.length + picked.length;
    });
  };

  const options = slash ? SNIPPETS.filter((s) => `${s.label} ${s.id}`.toLowerCase().includes(slash.filter.toLowerCase())) : [];
  const pickSnippet = (s: Snippet) => {
    const t = typeof s.text === 'function' ? s.text(projectKey) : s.text;
    const from = slash!.at;
    setSlash(null);
    insert(t, false, from);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      if (!busy) void save();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'b') return e.preventDefault(), wrap('**', 'bold');
    if ((e.metaKey || e.ctrlKey) && e.key === 'i') return e.preventDefault(), wrap('*', 'italic');
    if (slash) {
      if (e.key === 'ArrowDown') return e.preventDefault(), setSlash({ ...slash, pick: (slash.pick + 1) % Math.max(options.length, 1) });
      if (e.key === 'ArrowUp') return e.preventDefault(), setSlash({ ...slash, pick: (slash.pick - 1 + options.length) % Math.max(options.length, 1) });
      if ((e.key === 'Enter' || e.key === 'Tab') && options[slash.pick]) return e.preventDefault(), pickSnippet(options[slash.pick]);
      if (e.key === 'Escape') return e.preventDefault(), setSlash(null);
    }
    // Enter in a list carries the list on; on an empty item it ends the list.
    if (e.key === 'Enter' && !e.shiftKey && !slash) {
      const el = e.currentTarget;
      const lineStart = text.lastIndexOf('\n', el.selectionStart - 1) + 1;
      const line = text.slice(lineStart, el.selectionStart);
      const m = /^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)[.)] )(.*)$/.exec(line);
      if (m) {
        e.preventDefault();
        if (!m[4].trim()) {
          setText(text.slice(0, lineStart) + text.slice(el.selectionStart));
          requestAnimationFrame(() => (el.selectionStart = el.selectionEnd = lineStart));
          return;
        }
        const marker = m[3] ? `${Number(m[3]) + 1}${m[2].trim().slice(-1)} ` : m[2].replace(/\[[xX]\]/, '[ ]');
        insert(`\n${m[1]}${marker}|`);
      }
    }
  };

  const onChange = (value: string, cursor: number) => {
    setText(value);
    // A "/" at the start of a line, or after a space, opens the block menu.
    const lineStart = value.lastIndexOf('\n', cursor - 1) + 1;
    const typed = value.slice(lineStart, cursor);
    const m = /(^|\s)\/([\w ]{0,20})$/.exec(typed);
    if (m) setSlash((s) => ({ at: lineStart + typed.length - m[2].length - 1, filter: m[2], pick: s?.filter === m[2] ? s.pick : 0 }));
    else if (slash) setSlash(null);
  };

  return (
    <div className="doc-editor">
      <div className="doc-editor-bar">
        <input className="doc-emoji-input" value={emoji} maxLength={4} placeholder="☺" aria-label="Page icon (an emoji)" onChange={(e) => (setEmoji(e.target.value), share('emoji', e.target.value))} />
        <input className="doc-title-input" value={title} onChange={(e) => (setTitle(e.target.value), share('title', e.target.value))} placeholder="Page title" aria-label="Page title" />
      </div>
      {stored && <p className="doc-note meta">Brought back the changes you hadn’t saved in this browser.</p>}
      {liveNote && <p className="doc-note meta" role="status">{liveNote}</p>}
      {mode === 'markdown' && leftVisual.current && text === leftVisual.current.text && (
        <p className="doc-note meta" role="note">
          This page has blocks Markdown can’t hold, such as columns, expands or colours. They come back if you switch to Visual; saving from Markdown keeps only what Markdown can.
        </p>
      )}
      {mode === 'visual' && liveState === 'joining' ? (
        <p className="meta doc-editor-loading">Opening the editor…</p>
      ) : mode === 'visual' ? (
        <Suspense fallback={<p className="meta doc-editor-loading">Opening the editor…</p>}>
          <DocEditor
            key={`${rev}.${joins}.${live ? 'live' : 'solo'}`}
            live={live}
            handle={visual}
            initial={text}
            initialDoc={editorDoc}
            projectKey={projectKey}
            hooks={hooks}
            pages={pages}
            findItems={findItems}
            onChange={(md, d) => (setText(md), setDoc(d))}
            onSave={() => !busy && void save()}
            toolbarEnd={<button title="Edit the Markdown source" onClick={() => switchMode('markdown')}><Icon name="terminal" /> Markdown</button>}
          />
        </Suspense>
      ) : (
        <>
          <div className="doc-toolbar" role="toolbar" aria-label="Formatting">
            <button title="Heading" onClick={() => insert('## |', true)}>H2</button>
            <button title="Subheading" onClick={() => insert('### |', true)}>H3</button>
            <button title="Bold (Ctrl B)" onClick={() => wrap('**', 'bold')}><b>B</b></button>
            <button title="Italic (Ctrl I)" onClick={() => wrap('*', 'italic')}><i>I</i></button>
            <button title="Strikethrough" onClick={() => wrap('~~', 'text')}><s>S</s></button>
            <button title="Inline code" onClick={() => wrap('`', 'code')}><code>{'<>'}</code></button>
            <button title="Link" onClick={() => insert('[|](https://)')}>Link</button>
            <span className="sep" />
            <button title="Checklist" onClick={() => insert('- [ ] |', true)}><Icon name="check" /></button>
            <button title="Bulleted list" onClick={() => insert('- |', true)}><Icon name="list" /></button>
            <button title="Table" onClick={() => insert('| Column | Column |\n| --- | --- |\n| | |', true)}><Icon name="grid" /></button>
            <button title="Info panel" onClick={() => insert('> [!INFO]\n> |', true)}><Icon name="open" /></button>
            <span className="sep" />
            <button title="Mention a work item" onClick={() => setMention((m) => !m)} className={mention ? 'on' : ''}><Icon name="story" /> Work item</button>
            <button title="A live list of work items" onClick={() => insert(`\`\`\`tql\nproject = ${projectKey} AND status != done|\n\`\`\``, true)}><Icon name="filter" /> Live list</button>
            <button title="Release readiness, always current" onClick={() => insert('```release\n|\n```', true)}><Icon name="readiness" /> Readiness</button>
            <span className="spacer" />
            <span className="meta small">Type / for blocks</span>
            <button title="Write as the page will look" onClick={() => switchMode('visual')}><Icon name="edit" /> Visual</button>
            <button className={preview ? 'on' : ''} onClick={() => (setPreview(!preview), localStorage.setItem('trace.docPreview', preview ? 'off' : 'on'))}>
              <Icon name="eye" /> Preview
            </button>
          </div>
          {mention && (
            <div className="doc-mention">
              <ItemSearch api={api} projectKey={projectKey} placeholder="Find a work item to mention…" clearOnPick onPick={(ref) => (insert(`${ref} `), setMention(false))} />
            </div>
          )}
          <div className={`doc-editor-panes ${preview ? 'split' : ''}`}>
            <div className="doc-source">
              <textarea
                ref={area}
                value={text}
                spellCheck
                aria-label="Page text (Markdown)"
                placeholder={`Write in Markdown. Type / for headings, checklists, tables, panels, live lists and release readiness.\nMention ${projectKey}-12 to link a work item.`}
                onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
                onKeyDown={onKeyDown}
                onBlur={() => setTimeout(() => setSlash(null), 150)}
              />
              {slash && options.length > 0 && (
                <ul className="doc-slash" role="listbox" aria-label="Insert a block" style={{ top: slashTop }}>
                  {options.map((s, i) => (
                    <li key={s.id} role="option" aria-selected={i === slash.pick}>
                      <button onMouseDown={(e) => (e.preventDefault(), pickSnippet(s))} className={i === slash.pick ? 'on' : ''}>
                        <Icon name={s.icon} />
                        <span><b>{s.label}</b><span className="meta">{s.hint}</span></span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {preview && (
              <div className="doc-preview" aria-label="Preview">
                <h1 className="doc-preview-title">{emoji} {title}</h1>
                <Markdown source={text} hooks={hooks} />
              </div>
            )}
          </div>
        </>
      )}
      {conflict && (
        <div className="doc-conflict" role="alert">
          <Icon name="warn" />
          <div>
            <b>{who(conflict.updated_by)} saved version {conflict.version} while you were editing.</b>
            <p className="meta">Your text is still here. Keep yours to save over theirs (theirs stays in the history), or start again from theirs.</p>
          </div>
          <button onClick={() => (setBase(conflict.version), setConflict(null))}>Keep mine</button>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(mode === 'visual' ? visual.current?.markdown() ?? text : text);
              setTitle(conflict.title);
              setText(conflict.body);
              setEditorDoc(conflict.content ?? null);
              setDoc(conflict.content ?? null);
              setRev((r) => r + 1);
              setBase(conflict.version);
              setConflict(null);
            }}
          >
            Use theirs (mine is copied)
          </button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="doc-editor-foot">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you change? (optional, shown in the history)" aria-label="What changed" maxLength={300} />
        <button
          title={live && dirty ? 'The changes stay in the shared draft for whoever edits next' : undefined}
          onClick={() => {
            localStorage.removeItem(draftKey);
            onDone(null);
          }}
        >
          {dirty && !live ? 'Discard changes' : 'Close'}
        </button>
        <button className="primary" disabled={busy || !title.trim() || !dirty} onClick={() => save()}>
          {busy ? 'Saving…' : 'Save'} <kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} S</kbd>
        </button>
      </div>
    </div>
  );
}

// ---- history ----

function History({ api, projectKey, page, canEdit, onBack, onRestored }: {
  api: Api; projectKey: string; page: DocPage; canEdit: boolean; onBack: () => void; onRestored: (p: DocPage) => void;
}) {
  const [rows, setRows] = useState<DocVersionRow[]>([]);
  const [picked, setPicked] = useState(page.version);
  const [version, setVersion] = useState<DocVersion | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.docVersions(projectKey, page.number).then(setRows, (e) => setError(e.message)), [api, projectKey, page.number, page.version]);
  useEffect(() => void api.docVersion(projectKey, page.number, picked).then(setVersion, (e) => setError(e.message)), [api, projectKey, page.number, picked]);

  const changes = version?.diff.filter((d) => d.op !== 'same').length ?? 0;
  // Show changed lines with three lines around them, as a code review does.
  const shown = useMemo(() => {
    if (!version) return [];
    if (showAll) return version.diff.map((d, i) => ({ ...d, i }));
    const keep = new Set<number>();
    version.diff.forEach((d, i) => {
      if (d.op !== 'same') for (let j = i - 3; j <= i + 3; j++) keep.add(j);
    });
    const out: ({ op: string; text: string; i: number } | { gap: number })[] = [];
    let gap = 0;
    version.diff.forEach((d, i) => {
      if (keep.has(i)) {
        if (gap) out.push({ gap });
        gap = 0;
        out.push({ ...d, i });
      } else gap++;
    });
    if (gap) out.push({ gap });
    return out;
  }, [version, showAll]);

  return (
    <div className="doc-history">
      <header className="doc-head">
        <div>
          <button className="link" onClick={onBack}>← Back to the page</button>
          <h1>History of “{page.title}”</h1>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      <div className="doc-history-layout">
        <ol className="doc-versions">
          {rows.map((r) => (
            <li key={r.version}>
              <button className={r.version === picked ? 'on' : ''} onClick={() => setPicked(r.version)}>
                <b>v{r.version}{r.version === page.version && <span className="docs-status verified">Current</span>}</b>
                <span>{r.note || (r.version === 1 ? 'Created' : 'Edited')}</span>
                <span className="meta">{who(r.actor)} · {ago(r.created_at)}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="doc-diff-wrap">
          {version && (
            <>
              <div className="doc-diff-head">
                <span>
                  <b>v{version.version}</b> {version.against ? <>compared with v{version.against}</> : 'as first written'} ·{' '}
                  <span className="meta">{changes} line{changes === 1 ? '' : 's'} changed</span>
                  {version.title !== page.title && <span className="meta"> · titled “{version.title}”</span>}
                </span>
                <span className="spacer" />
                <button onClick={() => setShowAll((s) => !s)}>{showAll ? 'Only changes' : 'Whole page'}</button>
                {canEdit && version.version !== page.version && (
                  <button className="primary" onClick={async () => onRestored(await api.restoreDoc(projectKey, page.number, version.version))}>
                    Restore this version
                  </button>
                )}
              </div>
              <pre className="doc-diff">
                {shown.map((d, k) =>
                  'gap' in d ? (
                    <span key={`g${k}`} className="gap">⋯ {d.gap} unchanged line{d.gap === 1 ? '' : 's'}</span>
                  ) : (
                    <span key={d.i} className={d.op}>
                      <i>{d.op === 'add' ? '+' : d.op === 'del' ? '−' : ' '}</i>
                      {d.text || ' '}
                    </span>
                  ),
                )}
              </pre>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- dialogs ----

const RELEASE_TEMPLATES = ['release-notes', 'test-plan', 'requirements'];

function CreatePage({ api, projectKey, parent, tree, onClose, onCreated }: {
  api: Api; projectKey: string; parent: number | null; tree: DocNode[]; onClose: () => void; onCreated: (p: DocPage) => void;
}) {
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [template, setTemplate] = useState('blank');
  const [title, setTitle] = useState('');
  const [under, setUnder] = useState<number | null>(parent);
  const [releases, setReleases] = useState<ReleaseRow[]>([]);
  const [release, setRelease] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.docTemplates().then(setTemplates, () => setTemplates([])), [api]);
  useEffect(() => void api.releases(projectKey).then((r) => {
    setReleases(r);
    setRelease(r.find((x) => x.status === 'unreleased')?.name ?? r[0]?.name ?? '');
  }, () => setReleases([])), [api, projectKey]);

  const t = templates.find((x) => x.id === template);
  const submit = async () => {
    setBusy(true);
    try {
      onCreated(await api.createDoc(projectKey, {
        title: tr(title.trim() || (template === 'release-notes' && release ? `Release notes ${release}` : t && template !== 'blank' ? t.name : 'Untitled page')),
        template, parent: under, release: RELEASE_TEMPLATES.includes(template) && release ? release : undefined,
      }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal doc-create" onSubmit={(e) => (e.preventDefault(), submit())} aria-label="Create a page">
        <h2>Create a page</h2>
        <div className="doc-templates" role="radiogroup" aria-label="Template">
          {templates.map((x) => (
            <button
              type="button"
              key={x.id}
              role="radio"
              aria-checked={template === x.id}
              className={template === x.id ? 'on' : ''}
              onClick={() => setTemplate(x.id)}
            >
              <span className="docs-emoji big">{x.emoji || <Icon name="doc" />}</span>
              <b>{x.name}</b>
              <span className="meta">{x.description}</span>
            </button>
          ))}
        </div>
        <label>
          Title
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t && template !== 'blank' ? t.name : 'Untitled page'} maxLength={200} />
        </label>
        <div className="row">
          <label>
            Put it under
            <select value={under ?? ''} onChange={(e) => setUnder(e.target.value ? Number(e.target.value) : null)}>
              <option value="">The top of the space</option>
              {tree.map((p) => <option key={p.id} value={p.number}>{p.emoji} {nameOf(p)}</option>)}
            </select>
          </label>
          {RELEASE_TEMPLATES.includes(template) && releases.length > 0 && (
            <label>
              Release
              <select value={release} onChange={(e) => setRelease(e.target.value)}>
                {releases.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </div>
  );
}

function TasksDialog({ api, projectKey, page, onClose, onDone }: {
  api: Api; projectKey: string; page: DocPage; onClose: () => void; onDone: (p: DocPage) => void;
}) {
  // The same rule as the server: unchecked lines that name no item yet, outside code.
  const tasks = useMemo(() => {
    let fence = false;
    return page.body.split('\n').flatMap((l, line) => {
      if (/^\s*```/.test(l)) fence = !fence;
      const m = !fence && /^\s*[-*+] \[ \] (.+)$/.exec(l);
      if (!m || !m[1].trim() || /(?<![\w-])[A-Z][A-Z0-9]{1,9}-(?:(?:TC|DOC|RUN)-)?\d+(?![\w-])/.test(m[1])) return [];
      return [{ line, text: m[1].trim() }];
    });
  }, [page.body]);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(tasks.map((t) => t.line)));
  const [type, setType] = useState<'story' | 'task' | 'bug'>('story');
  const [parent, setParent] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ ref: string; title: string }[] | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DocPage | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      const r = await api.docToItems(projectKey, page.number, { type, lines: [...picked], parentRef: parent || undefined, baseVersion: page.version });
      setMade(r.created);
      setResult(r.page);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && (result ? onDone(result) : onClose())}>
      <div className="modal doc-tasks" role="dialog" aria-label="Create work items">
        <h2>{made ? `Created ${made.length} work item${made.length === 1 ? '' : 's'}` : 'Turn tasks into work items'}</h2>
        {made ? (
          <>
            <p className="meta">Each task now names its item, so the page shows its live status, and the item lists this page.</p>
            <ul className="doc-made">{made.map((m) => <li key={m.ref}><span className="mono">{m.ref}</span> {m.title}</li>)}</ul>
            <div className="modal-actions"><button className="primary" onClick={() => onDone(result!)}>Done</button></div>
          </>
        ) : (
          <>
            <ul className="doc-task-list">
              {tasks.map((t) => (
                <li key={t.line}>
                  <label>
                    <input
                      type="checkbox"
                      checked={picked.has(t.line)}
                      onChange={(e) => setPicked((p) => {
                        const next = new Set(p);
                        if (e.target.checked) next.add(t.line);
                        else next.delete(t.line);
                        return next;
                      })}
                    />
                    {t.text}
                  </label>
                </li>
              ))}
            </ul>
            <div className="row">
              <label>
                Create them as
                <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                  <option value="story">Stories</option>
                  <option value="task">Tasks</option>
                  <option value="bug">Bugs</option>
                </select>
              </label>
              <label>
                Under an epic or story (optional)
                <ItemSearch api={api} projectKey={projectKey} value={parent} onPick={setParent} placeholder="Search epics…" />
              </label>
            </div>
            {error && <p className="error">{error}</p>}
            <div className="modal-actions">
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={busy || picked.size === 0} onClick={run}>
                {busy ? 'Creating…' : `Create ${picked.size} item${picked.size === 1 ? '' : 's'}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ImportConfluence({ api, projectKey, onClose, onImported }: { api: Api; projectKey: string; onClose: () => void; onImported: (p: DocPage) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        aria-label="Import from Confluence"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            onImported(await api.importConfluence(projectKey, { url: url.trim() }));
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <h2>Import a Confluence page</h2>
        <p className="meta">
          Trace reads the page with the Jira connection in Project settings and keeps its headings, lists, tables, panels and code.
          Mentions of Jira keys you imported turn into live links.
        </p>
        <label>
          Page address
          <input autoFocus required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-site.atlassian.net/wiki/spaces/…/pages/123/…" />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Importing…' : 'Import'}</button>
        </div>
      </form>
    </div>
  );
}

/** The pages that mention an item, for its panel. */
export function ItemDocs({ api, itemRef, onOpenDoc }: { api: Api; itemRef: string; onOpenDoc?: (ref: string) => void }) {
  const [docs, setDocs] = useState<DocHit[] | null>(null);
  useEffect(() => void api.itemDocs(itemRef).then(setDocs, () => setDocs([])), [api, itemRef]);
  if (!docs?.length) return null;
  return (
    <section className="item-docs" aria-label="Wiki">
      <h4>Wiki <span className="meta">{docs.length}</span></h4>
      <ul>
        {docs.map((d) => (
          <li key={d.ref}>
            <button className="link" onClick={() => onOpenDoc?.(d.ref)} disabled={!onOpenDoc}>
              <span className="docs-emoji">{d.emoji || <Icon name="doc" />}</span> {d.title}
            </button>
            <span className="meta">{STATUS_LABEL[d.status]} · {ago(d.updated_at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---- Confluence: files on pages, and whole spaces kept in step ----

export const fileSize = (n: number) => (tr(n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`));

/** A picture on the page. Files need the auth header, so it is fetched, then shown. */
function AttachmentImage({ api, id, alt }: { api: Api; id: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    let gone = false;
    api.docFile(id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => setFailed(true));
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, id]);
  if (failed) return <span className="doc-file-missing meta">{alt || 'Picture'} (not in Trace)</span>;
  if (!url) return <span className="doc-img-loading" aria-label={`Loading ${alt}`} />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="doc-img">
      <img src={url} alt={alt} loading="lazy" />
    </a>
  );
}

/** Downloads a file on the page, with the auth header. */
async function download(api: Api, id: string, name: string) {
  const url = await api.docFile(id);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AttachmentLink({ api, id, label }: { api: Api; id: string; label: string }) {
  const [error, setError] = useState('');
  return (
    <button className="link doc-file-link" title={error || 'Download'} onClick={() => download(api, id, label.replace(/^📎\s*/, '')).catch((e) => setError(e.message))}>
      {label}
    </button>
  );
}

/** Where a synced page comes from, and when it was last brought up to date. */
function SyncedFrom({ page }: { page: DocPage }) {
  const removed = !!page.source_removed_at;
  return (
    <div className={`doc-synced${removed ? ' removed' : ''}`} role="note">
      <Icon name={removed ? 'warn' : 'refresh'} />
      <span>
        {removed ? (
          <>No longer in Confluence since {ago(page.source_removed_at!)}: it was deleted, archived or moved to a space that isn’t synced. This copy stays.</>
        ) : (
          <>
            Synced from Confluence{page.source_version ? <> version {page.source_version}</> : null}
            {page.synced_at ? <>, checked {ago(page.synced_at)}</> : <>, being copied now</>}. Changes made in Confluence replace this page; earlier
            versions stay in its history.
          </>
        )}
      </span>
      {page.source_url && <a href={page.source_url} target="_blank" rel="noreferrer">Open in Confluence</a>}
    </div>
  );
}

/** The files on a page. */
function PageFiles({ api, projectKey, page }: { api: Api; projectKey: string; page: DocPage }) {
  const [files, setFiles] = useState<DocAttachment[]>([]);
  const [error, setError] = useState('');
  useEffect(() => void api.docAttachments(projectKey, page.number).then(setFiles, () => setFiles([])), [api, projectKey, page.number, page.version, page.synced_at]);
  if (!files.length) return null;
  return (
    <section className="doc-files" aria-label="Files">
      <h4>Files <span className="meta">{files.length}</span></h4>
      <ul>
        {files.map((f) => (
          <li key={f.id}>
            <Icon name={f.mime.startsWith('image/') ? 'eye' : 'doc'} />
            {f.stored ? (
              <button className="link" onClick={() => download(api, f.id, f.file_name).catch((e) => setError(e.message))}>{f.file_name}</button>
            ) : f.source_url ? (
              <a href={f.source_url} target="_blank" rel="noreferrer" title="Larger than Trace keeps: opens in Confluence">{f.file_name}</a>
            ) : (
              <span>{f.file_name}</span>
            )}
            <span className="meta">{fileSize(f.size)}{!f.stored && ' · in Confluence'}</span>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

const SYNC_LABEL: Record<string, string> = { running: tr('Syncing'), done: tr('Up to date'), failed: tr('Failed'), stopped: tr('Stopped') };

/** One line about a space's latest run. */
function syncLine(l: ConfluenceLink): string {
  const s = l.sync;
  if (!s) return tr('Not synced yet');
  if (s.status === 'running') {
    return tr(s.phase === 'listing' ? 'Reading the page list…' : `Copying ${Math.min(s.copied, s.due)} of ${s.due} pages`);
  }
  const parts = [] as string[];
  if (s.created) parts.push(tr(`${s.created} new`));
  if (s.updated) parts.push(tr(`${s.updated} changed`));
  if (s.removed) parts.push(tr(`${s.removed} gone from Confluence`));
  if (s.attachments) parts.push(tr(`${s.attachments} file${s.attachments === 1 ? '' : 's'}`));
  if (s.comments) parts.push(tr(`${s.comments} comment${s.comments === 1 ? '' : 's'}`));
  const when = s.finishedAt ? ago(s.finishedAt) : '';
  if (s.status === 'failed') return tr(`Failed ${when}: ${s.error ?? 'unknown error'}`);
  if (s.status === 'stopped') return tr(`Stopped ${when}${s.due ? ` after ${s.copied} of ${s.due} pages` : ''}; sync again to carry on`);
  return tr(`${parts.length ? parts.join(', ') : 'No changes'} · ${when}`);
}

/** Linked spaces, refreshed while any of them is syncing. */
function useConfluenceLinks(api: Api, key: string, onFinished?: () => void) {
  const [links, setLinks] = useState<ConfluenceLink[] | null>(null);
  const running = !!links?.some((l) => l.sync?.status === 'running');
  const load = useCallback(() => api.confluenceLinks(key).then(setLinks, () => setLinks([])), [api, key]);
  useEffect(() => void load(), [load]);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !running) onFinished?.();
    was.current = running;
    if (!running) return;
    const t = setInterval(() => void load(), 1500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, load]);
  return { links, setLinks, load };
}

function SyncBar({ l }: { l: ConfluenceLink }) {
  const s = l.sync;
  if (s?.status !== 'running') return null;
  const pct = s.phase === 'listing' || !s.due ? null : Math.round((Math.min(s.copied, s.due) / s.due) * 100);
  return (
    <div className={`cf-bar${pct === null ? ' busy' : ''}`} role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: pct === null ? '30%' : `${pct}%` }} />
    </div>
  );
}

/** The space home's summary of the Confluence spaces kept in step. */
function ConfluenceStrip({ api, project, onManage, onOpen, onSynced }: {
  api: Api; project: Project; onManage?: () => void; onOpen: (n: number) => void; onSynced: () => void;
}) {
  const { links } = useConfluenceLinks(api, project.key, onSynced);
  if (!links?.length) return null;
  return (
    <section className="cf-strip" aria-label="Synced Confluence spaces">
      <div className="cf-strip-head">
        <h3><Icon name="refresh" /> Synced from Confluence</h3>
        {onManage && <button onClick={onManage}>Manage</button>}
      </div>
      <ul>
        {links.map((l) => (
          <li key={l.id}>
            <button className="link" disabled={!l.home} onClick={() => l.home && onOpen(l.home)}>{l.spaceName}</button>
            <span className="mono meta">{l.spaceKey}</span>
            <span className="meta">{l.pages} pages</span>
            <span className={`cf-state ${l.sync?.status ?? 'none'}`}>{SYNC_LABEL[l.sync?.status ?? ''] ?? 'Not synced'}</span>
            <span className="meta cf-line">{syncLine(l)}</span>
            <SyncBar l={l} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Picks Confluence spaces to keep in step with this project's Docs, and runs, stops and unlinks them. */
function ConfluenceSync({ api, project, onClose, onChanged, onOpenPage }: {
  api: Api; project: Project; onClose: () => void; onChanged: () => void; onOpenPage: (n: number) => void;
}) {
  const key = project.key;
  const { links, setLinks } = useConfluenceLinks(api, key, onChanged);
  const [spaces, setSpaces] = useState<ConfluenceSpace[] | null>(null);
  const [site, setSite] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const loadSpaces = useCallback(
    () => api.confluenceSpaces(key).then((r) => (setSpaces(r.spaces), setSite(r.site)), (e) => (setSpaces([]), setError(e.message))),
    [api, key],
  );
  useEffect(() => void loadSpaces(), [loadSpaces]);

  const act = async (fn: () => Promise<ConfluenceLink[]>) => {
    setBusy(true);
    setError('');
    try {
      setLinks(await fn());
      void loadSpaces();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const unlinked = (spaces ?? []).filter((s) => !s.linked);
  const shown = unlinked.filter((s) => !filter || `${s.name} ${s.key}`.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (k: string) => setPicked((p) => {
    const next = new Set(p);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    return next;
  });
  const allShown = shown.length > 0 && shown.every((s) => picked.has(s.key));

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal cf-modal" role="dialog" aria-label="Sync Confluence spaces">
        <header className="cf-modal-head">
          <h2>Sync Confluence spaces</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        <p className="meta">
          Every page and blog post in a space comes into {project.name}’s docs with its page tree, pictures, files and comments,
          read with the Jira connection{site ? <> to <b>{new URL(site).host}</b></> : null}. After the first copy, each sync reads only what changed.
          Links between pages become live page links, and Jira keys become live chips.
        </p>

        {links && links.length > 0 && (
          <section className="cf-links" aria-label="Spaces kept in step">
            <div className="cf-section-head">
              <h3>Kept in step</h3>
              <button disabled={busy || links.every((l) => l.sync?.status === 'running')} onClick={() => act(() => api.syncConfluence(key))}>
                <Icon name="refresh" /> Sync all now
              </button>
            </div>
            <ul>
              {links.map((l) => {
                const running = l.sync?.status === 'running';
                return (
                  <li key={l.id} className="cf-link">
                    <div className="cf-link-main">
                      <div>
                        <b>{l.spaceName}</b> <span className="mono meta">{l.spaceKey}</span>
                        <span className={`cf-state ${l.sync?.status ?? 'none'}`}>{SYNC_LABEL[l.sync?.status ?? ''] ?? 'Not synced'}</span>
                      </div>
                      <div className="meta">
                        {l.pages} pages · {syncLine(l)}
                      </div>
                      <SyncBar l={l} />
                      {!!l.sync?.warnings.length && (
                        <>
                          <button className="link cf-warn-toggle" onClick={() => setOpen(open === l.id ? null : l.id)}>
                            <Icon name="warn" /> {l.sync.warnings.length} note{l.sync.warnings.length === 1 ? '' : 's'}
                          </button>
                          {open === l.id && <ul className="cf-warnings">{l.sync.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
                        </>
                      )}
                    </div>
                    <div className="cf-link-actions">
                      <label className="cf-auto" title="Sync again on its own every hour">
                        <input type="checkbox" checked={l.auto} disabled={busy} onChange={(e) => act(() => api.setConfluenceAuto(key, l.id, e.target.checked))} />
                        Hourly
                      </label>
                      {l.home && <button onClick={() => onOpenPage(l.home!)}>Open page</button>}
                      {running ? (
                        <button disabled={busy} onClick={() => act(() => api.stopConfluence(key, l.id))}>Stop</button>
                      ) : (
                        <button disabled={busy} onClick={() => act(() => api.syncConfluence(key, l.id))}>Sync now</button>
                      )}
                      <Menu label={<Icon name="more" />} aria={`More for ${l.spaceKey}`}>
                        {(close) => (
                          <button className="danger" onClick={() => (close(), void act(() => api.unlinkConfluence(key, l.id)))}>
                            <Icon name="close" /> Stop syncing (keep the pages)
                          </button>
                        )}
                      </Menu>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="cf-pick" aria-label="Add spaces">
          <div className="cf-section-head">
            <h3>{links?.length ? 'Add spaces' : 'Pick the spaces to bring in'}</h3>
            {unlinked.length > 6 && (
              <input className="cf-filter" placeholder="Filter spaces" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter spaces" />
            )}
          </div>
          {spaces === null ? (
            <p className="meta">Reading the spaces this account can see…</p>
          ) : unlinked.length === 0 ? (
            <p className="meta">{spaces.length ? 'Every space this account can see is synced here.' : 'This account can’t see any spaces.'}</p>
          ) : (
            <>
              <label className="cf-space all">
                <input type="checkbox" checked={allShown} onChange={() => setPicked(allShown ? new Set() : new Set([...picked, ...shown.map((s) => s.key)]))} />
                <b>{filter ? 'All shown spaces' : 'All spaces'}</b> <span className="meta">{shown.length}</span>
              </label>
              <div className="cf-spaces">
                {shown.map((s) => (
                  <label key={s.id} className="cf-space">
                    <input type="checkbox" checked={picked.has(s.key)} onChange={() => toggle(s.key)} />
                    <span className="cf-space-name">{s.name}</span>
                    <span className="mono meta">{s.key}</span>
                    {s.type === 'personal' && <span className="meta">personal</span>}
                    {s.linkedTo.length > 0 && <span className="meta">also in {s.linkedTo.join(', ')}</span>}
                  </label>
                ))}
              </div>
            </>
          )}
        </section>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <label className="cf-auto">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Keep them in step every hour
          </label>
          <span className="spacer" />
          <button type="button" onClick={onClose}>Close</button>
          <button
            className="primary"
            disabled={busy || picked.size === 0}
            onClick={() => act(() => api.linkConfluence(key, { spaces: [...picked], auto })).then(() => setPicked(new Set()))}
          >
            {busy ? 'Starting…' : picked.size ? `Sync ${picked.size} space${picked.size === 1 ? '' : 's'}` : 'Sync'}
          </button>
        </div>
      </div>
    </div>
  );
}
