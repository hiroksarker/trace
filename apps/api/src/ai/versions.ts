import { norm, type Analysis, type DesignedCase } from './requirements.js';

/** The ticket as it was when a version was made, to notice later that it changed. */
export interface Snapshot { title: string; description: string; criteria: string[] }
/** A wiki page a version was made from. */
export interface ReadPage { ref: string; label: string; version: number }

export interface Change { what: 'title' | 'description' | 'criteria' | 'wiki'; label?: string }

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/** What changed in the requirement since a version was made. Empty for versions from before this was kept. */
export function changesSince(then: Snapshot | undefined, now: Snapshot, read: ReadPage[] = [], pages: Map<string, number> = new Map()): Change[] {
  if (!then) return [];
  const changes: Change[] = [];
  if (!same(then.title, now.title)) changes.push({ what: 'title' });
  if (!same(then.description, now.description)) changes.push({ what: 'description' });
  if (then.criteria.length !== now.criteria.length || then.criteria.some((c, i) => !same(c, now.criteria[i]))) changes.push({ what: 'criteria' });
  for (const p of read) if (pages.has(p.ref) && pages.get(p.ref)! > p.version) changes.push({ what: 'wiki', label: p.label });
  return changes;
}

const lines = (a: Analysis) => [...a.acceptance_criteria, ...a.business_rules, ...a.must_never_happen];

/** What a version asks for that the one before didn't, and the other way round. */
export function difference(before: Analysis, after: Analysis): { added: string[]; removed: string[] } {
  const had = new Set(lines(before).map((l) => norm(l.text)));
  const has = new Set(lines(after).map((l) => norm(l.text)));
  return { added: lines(after).filter((l) => !had.has(norm(l.text))).map((l) => l.id), removed: lines(before).filter((l) => !has.has(norm(l.text))).map((l) => l.text) };
}

/** A line a person sent: with the id it had, or none for a new one. */
export interface EditedLine { id?: string; text: string }
export interface Edit { criteria: EditedLine[]; rules: EditedLine[]; never: EditedLine[]; questions: string[] }

/**
 * A person's changes to a version. The ticket's own criteria are changed on the ticket, not here. A line keeps its id, so
 * its tests stay with it, and what a person wrote or took out is remembered for the next time AI works. A new line never
 * gets an id in `traced`: a test may still point at the line that had it.
 */
export function applyEdit(base: Analysis, edit: Edit, actor: string, traced: string[] = []): Analysis {
  const merge = <T extends { id: string; text: string; edited_by?: string }>(prefix: string, old: T[], sent: EditedLine[], first: number, fresh: (id: string, text: string) => T): T[] => {
    let next = Math.max(first, ...[...old.map((l) => l.id), ...traced].map((id) => (id.startsWith(`${prefix}-`) ? Number(id.split('-')[1]) || 0 : 0)));
    const used = new Set<string>();
    return sent.filter((l) => l.text.trim()).map((l) => {
      const text = l.text.trim();
      const was = old.find((o) => o.id === l.id && !used.has(o.id));
      if (!was) return fresh(`${prefix}-${++next}`, text);
      used.add(was.id);
      return same(was.text, text) ? was : { ...was, text, edited_by: actor };
    });
  };
  const own = base.acceptance_criteria.filter((c) => !c.derived);
  const derived = base.acceptance_criteria.filter((c) => c.derived);
  const after: Analysis = {
    ...base,
    acceptance_criteria: [
      ...own,
      ...merge('AC', derived, edit.criteria, own.length, (id, text) => ({ id, text, derived: true, source: actor, edited_by: actor })),
    ],
    business_rules: merge('BR', base.business_rules, edit.rules, 0, (id, text) => ({ id, text, source: actor, edited_by: actor })),
    must_never_happen: merge('NV', base.must_never_happen, edit.never, 0, (id, text) => ({ id, text, why: '', edited_by: actor })),
    open_questions: edit.questions.map((q) => q.trim()).filter(Boolean),
  };
  const ids = new Set(lines(after).map((l) => l.id));
  const has = new Set(lines(after).map((l) => norm(l.text)));
  after.taken_out = [...new Set([
    ...(base.taken_out ?? []),
    ...[...derived, ...base.business_rules, ...base.must_never_happen].filter((l) => !ids.has(l.id)).map((l) => l.text),
  ])].filter((t) => !has.has(norm(t)));
  return after;
}

/** Puts back what people wrote when AI left it out, and takes out what people took out. */
export function keepPeoplesWork(now: Analysis, before: Analysis | null): { analysis: Analysis; gone: string[] } {
  if (!before) return { analysis: now, gone: [] };
  const out = new Set((before.taken_out ?? []).map(norm));
  const gone: string[] = [];
  const merge = <T extends { id: string; text: string; edited_by?: string }>(prefix: string, mine: T[], old: T[], first = 0): T[] => {
    const left = mine.filter((l) => !out.has(norm(l.text)) || (gone.push(l.id), false));
    let next = Math.max(first, ...mine.map((l) => Number(l.id.split('-')[1]) || 0));
    const theirs = new Map(old.filter((l) => l.edited_by).map((l) => [norm(l.text), l]));
    const marked = left.map((l) => {
      const was = theirs.get(norm(l.text));
      theirs.delete(norm(l.text));
      return was ? { ...l, edited_by: was.edited_by } : l;
    });
    return [...marked, ...[...theirs.values()].map((l) => ({ ...l, id: `${prefix}-${++next}` }))];
  };
  const own = now.acceptance_criteria.filter((c) => !c.derived);
  const everywhere = new Set(own.map((c) => norm(c.text)));
  const analysis: Analysis = {
    ...now,
    acceptance_criteria: [
      ...own,
      ...merge('AC', now.acceptance_criteria.filter((c) => c.derived), before.acceptance_criteria.filter((c) => c.derived && !everywhere.has(norm(c.text))), own.length),
    ],
    business_rules: merge('BR', now.business_rules, before.business_rules),
    must_never_happen: merge('NV', now.must_never_happen, before.must_never_happen),
    ...(before.taken_out?.length ? { taken_out: before.taken_out } : {}),
  };
  return { analysis, gone };
}

/** What a stored draft of a version holds, as far as the checks need it. */
type StoredCase = Partial<DesignedCase> & { title: string; kind: DesignedCase['kind']; motivatingRisk?: string };

/** A stored draft as the case it was designed as, so the checks can run again after an edit. */
export const caseOf = (p: StoredCase, tracesTo: string[]): DesignedCase => ({
  title: p.title, priority: p.priority ?? 'medium', kind: p.kind, preconditions: p.preconditions ?? '', steps: p.steps ?? [], traces_to: tracesTo,
  oracle: p.oracle ?? { kind: 'observed', ref: '', question: '' }, motivating_risk: p.motivatingRisk ?? '',
});
