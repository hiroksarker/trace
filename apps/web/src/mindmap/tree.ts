import type { DesignDifference, DesignedDraft, ItemDetail, ItemTests, RunDetail, RunMap, TestCaseRow, TestDesign } from '../api';
import { tr } from '../i18n';

/** One thing on a mind map, with what grows out of it. */
export interface MindNode {
  /** Its place in the map, such as "Checkout/Payments/SHOP-TC-4". Stays the same when the map is read again. */
  id: string;
  kind: 'root' | 'branch' | 'case' | 'draft' | 'step' | 'gap' | 'question' | 'more';
  title: string;
  /** A line under the title. */
  note?: string;
  /** The result of a case or a step. */
  status?: string;
  /** The case or draft to open. */
  ref?: string;
  /** Starts open in a large map too. */
  open?: boolean;
  children: MindNode[];
}

type Leaf = Omit<MindNode, 'id' | 'children'> & { children?: Leaf[] };
/** Gives every node its id, from the names on the way to it. */
function grow(leaf: Leaf, at = ''): MindNode {
  const seen = new Map<string, number>();
  return {
    ...leaf, id: at || 'root',
    children: (leaf.children ?? []).map((c) => {
      const name = `${at}/${c.ref ?? c.title}`;
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      return grow(c, n ? `${name}#${n}` : name);
    }),
  };
}

/** What is under a node: its different cases, and how many of them failed. */
export function tally(node: MindNode): { cases: number; failed: number; drafts: number; gaps: number } {
  const all = { cases: new Set<string>(), failed: new Set<string>(), drafts: new Set<string>(), gaps: 0 };
  const walk = (n: MindNode) => {
    if (n.kind === 'case') {
      all.cases.add(n.ref!);
      if (n.status === 'failed') all.failed.add(n.ref!);
    }
    if (n.kind === 'draft') all.drafts.add(n.ref!);
    if (n.kind === 'gap') all.gaps++;
    n.children.forEach(walk);
  };
  walk(node);
  return { cases: all.cases.size, failed: all.failed.size, drafts: all.drafts.size, gaps: all.gaps };
}

interface Folder { folders: Map<string, Folder>; leaves: Leaf[] }
/** Puts cases under the folders they are in. Folders come before the cases beside them. */
function byFolder(list: { feature: string; leaf: Leaf }[]): Leaf[] {
  const top: Folder = { folders: new Map(), leaves: [] };
  for (const { feature, leaf } of list) {
    let at = top;
    for (const name of feature.split(' > ').filter(Boolean)) {
      if (!at.folders.has(name)) at.folders.set(name, { folders: new Map(), leaves: [] });
      at = at.folders.get(name)!;
    }
    at.leaves.push(leaf);
  }
  const out = (f: Folder): Leaf[] => [...[...f.folders].map(([title, sub]): Leaf => ({ kind: 'branch', title, children: out(sub) })), ...f.leaves];
  return out(top);
}

/** A feature, its folders and their test cases, with each case's latest result. `folder` is "" for the whole project. */
export function featureTree(project: string, folder: string, cases: TestCaseRow[], results: Map<string, string>): MindNode {
  const inside = cases.filter((c) => c.status !== 'deprecated' && (!folder || c.feature === folder || c.feature.startsWith(`${folder} > `)));
  return grow({
    kind: 'root', title: folder ? folder.split(' > ').at(-1)! : project,
    children: byFolder(inside.map((c) => ({
      feature: folder ? c.feature.slice(folder.length + 3) : c.feature,
      leaf: { kind: 'case', title: c.title, ref: c.ref, status: results.get(c.ref) ?? 'untested' },
    }))),
  });
}

/** A ticket with its tests, and the version of its design to show. */
export interface Story {
  item: ItemDetail;
  tests: ItemTests['tests'];
  design: TestDesign | null;
  drafts: DesignedDraft[];
  /** What this version changed. */
  difference?: DesignDifference | null;
  /** The version is not the newest: show the ticket's criteria as they were then. */
  old?: boolean;
}

/**
 * What a ticket asks for, as its logic: each acceptance criterion, rule and thing that must never happen, with the
 * tests that check it. An epic shows its stories. Something no test checks says so.
 */
function storyBranches({ item, tests, design, drafts, difference, old }: Story): Leaf[] {
  const a = design?.analysis;
  const known = new Map(tests.map((t) => [t.ref, t]));
  const judged = new Map((a?.tests ?? []).map((t) => [t.ref, t]));
  const placed = new Set<string>();
  const caseLeaf = (ref: string): Leaf[] => {
    const t = known.get(ref);
    if (!t) return [];
    placed.add(ref);
    const j = judged.get(ref);
    const note = j?.verdict === 'update' ? tr('Needs an update') : j?.verdict === 'outdated' ? tr('No longer fits') : undefined;
    return [{ kind: 'case', title: t.title, ref, status: t.status, note: note && (j!.why ? `${note}: ${j!.why}` : note) }];
  };
  const gap: Leaf = { kind: 'gap', title: tr('No test yet') };
  const tested = (title: string, refs: string[], waiting: DesignedDraft[], note?: string): Leaf => {
    const children = [
      ...[...new Set(refs)].flatMap(caseLeaf),
      ...waiting.map((d): Leaf => ({ kind: 'draft', title: d.title, ref: d.id })),
    ];
    return { kind: 'branch', title, note, children: children.length ? children : [gap] };
  };
  const from = (match: (d: DesignedDraft) => boolean) => {
    const mine = drafts.filter(match);
    return [mine.flatMap((d) => (d.status === 'accepted' && d.caseRef ? [d.caseRef] : [])), mine.filter((d) => d.status === 'pending')] as const;
  };
  const isNew = (id: string) => (difference?.added.includes(id) ? tr('New') : '');
  const traced = (r: { id: string; text: string; edited_by?: string }, note?: string) => {
    const [refs, waiting] = from((d) => d.tracesTo.includes(r.id));
    const there = (a?.tests ?? []).filter((t) => t.traces_to.includes(r.id)).map((t) => t.ref);
    return tested(r.text, [...there, ...refs], waiting, [note, isNew(r.id), r.edited_by && tr('Edited')].filter(Boolean).join(' · ') || undefined);
  };

  const own = (a?.acceptance_criteria ?? []).filter((c) => !c.derived);
  const children: Leaf[] = [
    ...(old ? own.map((c) => traced(c)) : item.criteria.map((c) => {
      const [refs, waiting] = from((d) => !!d.criterionIds?.includes(c.id));
      const line = own.find((o) => o.text === c.text);
      return tested(c.text, [...c.covered_by.map((t) => t.ref), ...refs], waiting, (line && isNew(line.id)) || undefined);
    })),
    ...(a?.acceptance_criteria ?? []).filter((c) => c.derived).map((c) => traced(c, c.edited_by ? undefined : tr('Worked out by AI'))),
    ...(a?.business_rules ?? []).map((r) => traced(r, tr('Rule'))),
    ...(a?.must_never_happen ?? []).map((r) => traced(r, tr('Must never happen'))),
    ...(item.children ?? []).map((c) => tested(c.title, tests.filter((t) => t.via.includes(c.ref)).map((t) => t.ref), [], c.ref)),
  ];
  const questions = (a?.open_questions ?? []).map((title): Leaf => ({ kind: 'question', title }));
  if (questions.length) children.push({ kind: 'branch', title: tr('Open questions'), children: questions });
  const others = tests.filter((t) => !placed.has(t.ref)).flatMap((t) => caseLeaf(t.ref));
  const loose = drafts.filter((d) => d.status === 'pending' && !d.tracesTo.length).map((d): Leaf => ({ kind: 'draft', title: d.title, ref: d.id }));
  if (others.length + loose.length) children.push({ kind: 'branch', title: children.length ? tr('Other tests') : tr('Tests'), children: [...others, ...loose] });
  return children;
}

/** One ticket in the centre, or several as the first branches around it. */
export function storyTree(...stories: Story[]): MindNode {
  const [first] = stories;
  if (stories.length === 1) return grow({ kind: 'root', title: first.item.title, note: first.item.ref, children: storyBranches(first) });
  return grow({
    kind: 'root', title: tr(`${stories.length} stories`),
    children: stories.map((s) => ({ kind: 'branch', title: s.item.title, note: s.item.ref, open: stories.length <= 3, children: storyBranches(s) })),
  });
}

/** A run's tests by feature with their steps, or by the page of the app they went to. Follows the run while it goes on. */
export function runTree(run: RunDetail, map: RunMap | null, by: 'feature' | 'page'): MindNode {
  const live = new Map(map?.tests.map((t) => [t.caseRef, t]));
  const leaf = (r: RunDetail['results'][number]): Leaf => {
    const now = live.get(r.caseRef);
    const status = now && ['running', 'waiting'].includes(now.status) ? now.status : r.status;
    return { kind: 'case', title: r.title, ref: r.caseRef, status, note: status === 'running' ? now!.doing?.at(-1)?.text : undefined };
  };
  const root = { kind: 'root', title: run.name, note: run.ref } as const;
  if (by === 'page' && map?.pages.length) {
    const results = new Map(run.results.map((r) => [r.caseRef, r]));
    const went = new Set(map.pages.flatMap((p) => p.tests));
    const at = (refs: string[], failed?: string[]) => refs.flatMap((ref) => {
      const r = results.get(ref);
      if (!r) return [];
      const l = leaf(r);
      return [{ ...l, note: l.status === 'failed' && failed && !failed.includes(ref) ? tr('Stopped on another page') : l.note }];
    });
    const rest = at(run.results.map((r) => r.caseRef).filter((ref) => !went.has(ref)));
    return grow({
      ...root,
      children: [
        ...map.pages.map((p): Leaf => ({ kind: 'branch', title: p.path, children: at(p.tests, p.failed) })),
        ...(rest.length ? [{ kind: 'branch', title: tr('No page opened'), children: rest } as Leaf] : []),
      ],
    });
  }
  const folders = byFolder(run.results.map((r) => {
      const steps = (r.evidence ?? []).map((s): Leaf => ({
        kind: 'step', title: s.action || s.expected, status: s.status, ref: `step ${s.step}`, note: s.status === 'failed' ? (s.note ?? undefined) : undefined,
      }));
      const why: Leaf[] = !steps.length && r.status === 'failed' && r.message ? [{ kind: 'step', title: r.message.split('\n')[0], status: 'failed' }] : [];
      return { feature: r.feature ?? '', leaf: { ...leaf(r), children: [...steps, ...why] } };
  }));
  // One folder that holds everything says nothing as a branch, so its name goes in the centre.
  const only = folders.length === 1 && folders[0].kind === 'branch' ? folders[0] : null;
  return grow({ ...root, note: only ? `${run.ref} · ${only.title}` : run.ref, children: only?.children ?? folders });
}
