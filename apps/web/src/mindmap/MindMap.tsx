import './mindmap.css';
import '../testmap.css';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { useBoard } from '../mapBoard';
import { layout, SIZE } from './layout';
import { type MindNode, tally } from './tree';

/** Up to this many tests, a map starts open. A larger one starts with its branches closed, each with its number of tests. */
const FEW = 20;
/** A branch shows this many at first. The rest come with one click. */
const PART = 30;

const STATE: Record<string, string> = {
  passed: tr('Passed'), failed: tr('Failed'), blocked: tr('Blocked'), retest: tr('Retest'), skipped: tr('Skipped'), untested: tr('Untested'),
  running: tr('Running'), waiting: tr('Waiting for a runner'),
};
const DOT: Partial<Record<MindNode['kind'], string>> = { draft: 'sparkle', gap: 'warn', question: 'chat' };

/**
 * A mind map: the centre, its branches on both sides, and the tests at their ends. Choosing a branch opens or closes it,
 * and choosing a test opens the test.
 */
export function MindMap({ root, onOpen, empty }: { root: MindNode; onOpen: (node: MindNode) => void; empty?: ReactNode }) {
  const [large, setLarge] = useState(false);
  // What a person opened or closed themselves, and the branches they wanted all of.
  const [turned, setTurned] = useState<Map<string, boolean>>(new Map());
  const [whole, setWhole] = useState<Set<string>>(new Set());
  const [last, setLast] = useState(root.id);
  const sum = useMemo(() => tally(root), [root]);
  const few = sum.cases + sum.drafts <= FEW;

  const isOpen = (n: MindNode) => n.id === root.id || (turned.get(n.id) ?? (n.open || (few && (n.kind === 'branch' || (n.kind === 'case' && n.status === 'failed')))));
  const placed = useMemo(() => layout(root, (n) => {
    if (!n.children.length || !isOpen(n)) return [];
    if (n.children.length <= PART + 1 || whole.has(n.id)) return n.children;
    return [...n.children.slice(0, PART), { id: `${n.id}/…`, kind: 'more', title: tr(`${n.children.length - PART} more`), children: [] }];
  }), [root, turned, whole, few]);
  const { setFollow, board, zoom, fit, dragged, look, layer } = useBoard(placed, last, large, SIZE);
  useEffect(() => {
    if (!large) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setLarge(false);
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [large]);

  const turn = (n: MindNode) => {
    setTurned((t) => new Map(t).set(n.id, !isOpen(n)));
    setLast(n.id);
  };
  const turnAll = (open: boolean) => {
    const all = new Map<string, boolean>();
    const walk = (n: MindNode) => {
      // Steps stay closed: they are read one test at a time.
      if (n.children.length) all.set(n.id, open && n.kind !== 'case');
      n.children.forEach(walk);
    };
    walk(root);
    setTurned(all);
    setLast(root.id);
    setFollow(true);
  };
  const choose = (n: MindNode) => {
    if (n.kind === 'more') setWhole((w) => new Set(w).add(n.id.slice(0, -2)));
    else if (n.kind === 'case' || n.kind === 'draft') {
      setLarge(false);
      onOpen(n);
    } else if (n.children.length && n.id !== root.id) turn(n);
  };
  const spots = [...placed.values()];

  return (
    <section className={`mind ${large ? 'large' : ''}`} aria-label="Mind map">
      <div {...look} ref={board} onClickCapture={(e) => {
        // A drag that ends on something is not a click. A key press has no detail.
        if (e.detail && dragged()) e.stopPropagation();
      }}>
        <div {...layer}>
          <svg className="mind-lines" width={1} height={1} aria-hidden="true">
            {spots.map((s) => s.line && <path key={s.path} className={`mind-c${s.branch % 8}`} d={s.line} strokeWidth={s.node.kind === 'branch' ? 2.4 : 1.6} />)}
          </svg>
          {spots.map(({ node: n, side, branch, x, y, path }) => {
            if (n.id === root.id) {
              return (
                <div key={path} className="mind-root" style={{ left: x, top: y }} title={n.title}>
                  <b>{n.title}</b>
                  <span>{[n.note, sum.cases === 1 ? tr('1 test case') : tr(`${sum.cases} test cases`), sum.failed && tr(`${sum.failed} failed`)].filter(Boolean).join(' · ')}</span>
                </div>
              );
            }
            const under = n.children.length ? tally(n) : null;
            const open = isOpen(n);
            const count = n.kind === 'case' ? n.children.length : under ? under.cases + under.drafts : 0;
            return (
              <div key={path} className={`mind-node is-${n.kind} ${side < 0 ? 'left' : ''} mind-c${branch % 8}`} style={{ left: x, top: y }}>
                <button className="mind-name" title={[n.title, n.note].filter(Boolean).join('\n')} onClick={() => choose(n)} aria-expanded={n.kind === 'branch' && n.children.length ? open : undefined}>
                  {n.status && <i className={`mind-dot ${n.status}`} role="img" aria-label={STATE[n.status] ?? n.status} title={STATE[n.status] ?? n.status} />}
                  {DOT[n.kind] && <Icon name={DOT[n.kind]!} />}
                  <span className="mind-text"><span>{n.title}</span>{n.note && <small>{n.note}</small>}</span>
                </button>
                {under && (
                  <button className={`mind-count ${!open && n.kind === 'branch' && under.failed ? 'failed' : ''}`} onClick={() => turn(n)} aria-expanded={open}
                    aria-label={open ? tr(`Close ${n.title}`) : tr(`Open ${n.title}`)}
                    title={n.kind === 'case' ? tr(`${count} steps`) : under.failed ? tr(`${count} tests, ${under.failed} failed`) : tr(`${count} tests`)}>
                    {open ? <Icon name="minus" /> : count || '!'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {!root.children.length && <div className="map-empty meta">{empty}</div>}
        <div className="map-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.3)}><Icon name="plus" /></button>
          <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.3)}><Icon name="minus" /></button>
          <button aria-label={large ? 'Close full screen' : 'Full screen'} title={large ? 'Close full screen' : 'Full screen'} onClick={() => (setLarge(!large), setFollow(true))}><Icon name={large ? 'close' : 'expand'} /></button>
          {root.children.some((n) => n.children.length) && (
            <>
              <button onClick={() => turnAll(true)}>Open all</button>
              <button onClick={() => turnAll(false)}>Close all</button>
            </>
          )}
          <button onClick={fit}><Icon name="eye" /> Show all</button>
        </div>
      </div>
      <p className="mind-key meta">
        {(['passed', 'failed', 'untested'] as const).map((s) => <span key={s}><i className={`mind-dot ${s}`} /> {STATE[s]}</span>)}
        {sum.drafts > 0 && <span className="mind-draft-key"><Icon name="sparkle" /> Draft to review</span>}
        {sum.gaps > 0 && <span className="mind-gap-key"><Icon name="warn" /> No test yet</span>}
      </p>
    </section>
  );
}
