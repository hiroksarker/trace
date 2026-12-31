import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FeatureSwitch, Project } from '../api';
import { lockedBy, orderPages, type Page, PAGES, pageOf, pagesFor, sectionsOf } from './pages';

const project = (permissions: string[]) => ({ permissions }) as unknown as Project;
const off = (id: string) => ({ id, name: id, on: false }) as FeatureSwitch;
const all = project(['browse', 'manage_plan']);

describe('pages', () => {
  it('finds every page and keeps the sidebar as it was', () => {
    const names = (area: 'work' | 'tests', p = all, features: FeatureSwitch[] = []) =>
      sectionsOf(pagesFor(PAGES, { project: p, admin: false, features }), area).map((s) => `${s.title}: ${s.items.map((i) => i.title).join(', ')}`);
    expect(names('work')).toEqual([
      'Planning: Summary, Backlog, Board, Roadmap, Releases, Sprint reports, Flow report',
      'Project management: Project plan, Registers, Budget',
    ]);
    expect(names('tests')).toEqual([
      'Test Management: Overview, Todo, Milestones, Test runs & results, Test cases, Shared steps, Generate from requirements, Reports, AI quality',
      'Test automation: Automated tests, Tests in your code, Test plan from code, Test suites, Schedules, Explore an app, Healed steps, Visual changes, Environments',
      'QA practice: Test plans & sign-off, Case review, Exploratory sessions',
    ]);
    expect(names('work', project(['browse']))[1]).toBe('Project management: Project plan, Registers');
    expect(names('work', all, [off('plan')])).toHaveLength(1);
  });

  it('lists admin pages for admins, and project pages only with a project open', () => {
    const ids = (admin: boolean, p: Project | null) => pagesFor(PAGES, { project: p, admin, features: [] }).map((x) => x.id);
    expect(ids(false, all)).not.toContain('people');
    expect(ids(true, all)).toContain('people');
    expect(ids(true, null)).not.toContain('board');
  });

  it('keeps a paid page in the menus once its free month has ended', () => {
    const locked = { id: 'plan', name: 'Project plan', on: true, paid: true, locked: true } as FeatureSwitch;
    const plan = pagesFor(PAGES, { project: all, admin: false, features: [locked] }).find((p) => p.id === 'plan')!;
    expect(lockedBy(plan, [locked])).toBe(locked);
    expect(lockedBy(plan, [{ ...locked, locked: false }])).toBeUndefined();
    // Turned off by an admin comes first: then it isn't in the menus at all.
    expect(lockedBy(plan, [{ ...locked, on: false }])).toBeUndefined();
  });

  it('refuses two pages with one id', () => {
    const page = { id: 'a', order: 1 } as Page;
    expect(() => orderPages([page, { ...page }])).toThrow('two pages have the id "a"');
  });

  // A page's id is plain text, so this catches a typing mistake the compiler can't.
  it('only opens pages that exist', () => {
    const src = join(__dirname, '..');
    const missing: string[] = [];
    for (const f of (readdirSync(src, { recursive: true }) as string[]).filter((x) => /\.tsx?$/.test(x) && !x.includes('.test.'))) {
      const text = readFileSync(join(src, f), 'utf8');
      for (const m of text.matchAll(/\b(?:onView|setView|c\.go|go)\('(\w+)'|\bview [!=]== '(\w+)'/g)) {
        const id = (m[1] ?? m[2])!;
        if (!pageOf(id)) missing.push(`${f}: ${id}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
