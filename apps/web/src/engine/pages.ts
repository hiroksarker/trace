import type { FeatureSwitch, Project } from '../api';
import type { Page, ProjectPage, View } from './define';

export type { Page, View } from './define';

/** Puts pages in order, and refuses two with one id. */
export function orderPages(pages: Page[]): Page[] {
  const seen = new Set<string>();
  for (const p of pages) {
    if (seen.has(p.id)) throw new Error(`two pages have the id "${p.id}"`);
    seen.add(p.id);
  }
  return [...pages].sort((a, b) => a.order - b.order);
}

/** Every page in the app: whatever a `*.pages.tsx` file anywhere in `src` exports. */
export const PAGES: Page[] = orderPages(
  Object.values(import.meta.glob<Page[]>('../**/*.pages.tsx', { eager: true, import: 'default' })).flat(),
);

const byId = new Map(PAGES.map((p) => [p.id, p]));
export const pageOf = (view: View): Page | undefined => byId.get(view);
export const isTestView = (view: View) => {
  const p = pageOf(view);
  return p?.scope === 'project' && p.area === 'tests';
};
/** Pages that belong to no one project, so they show without a project's sidebar and crumbs. */
export const isGlobalView = (view: View) => pageOf(view)?.scope === 'workspace';

/** The feature a page belongs to, when the workspace has it turned off. */
export const turnedOff = (page: Page, features: FeatureSwitch[]): FeatureSwitch | undefined =>
  page.feature ? features.find((f) => f.id === page.feature && !f.on) : undefined;

/** The paid feature a page belongs to, when the free month and any licence have ended. It stays in the menus. */
export const lockedBy = (page: Page, features: FeatureSwitch[]): FeatureSwitch | undefined =>
  page.feature ? features.find((f) => f.id === page.feature && f.on && f.locked) : undefined;

/** The pages this person can open now. */
export const pagesFor = (pages: Page[], who: { project: Project | null; admin: boolean; features: FeatureSwitch[]; ownerOfServer?: boolean }): Page[] =>
  pages.filter(
    (p) =>
      !turnedOff(p, who.features) &&
      (!p.adminOnly || who.admin) &&
      (!p.ownerOfServer || !!who.ownerOfServer) &&
      (p.scope === 'workspace' || (!!who.project && (!p.when || p.when(who.project)))),
  );

/** The sidebar of one side of the app: its groups, in the order of their first page. */
export function sectionsOf(pages: Page[], area: ProjectPage['area']): { title: string; items: ProjectPage[] }[] {
  const sections = new Map<string, ProjectPage[]>();
  for (const p of pages) {
    if (p.scope !== 'project' || p.area !== area || !p.section) continue;
    sections.set(p.section, [...(sections.get(p.section) ?? []), p]);
  }
  return [...sections].map(([title, items]) => ({ title, items }));
}
