import type { ReactNode } from 'react';
import type { Api, FeatureSwitch, Me, Project } from '../api';
import type { NotificationsState } from '../Notifications';

/** A page's id, such as 'board'. Every page is found by it, so a new one needs no list changed. */
export type View = string;

/** What the engine gives every page. */
export interface PageContext {
  api: Api;
  me: Me;
  workspace: string;
  /** The person's member id in this workspace. */
  meId: string;
  /** Whether they are a workspace admin or owner. */
  admin: boolean;
  /** The open project, once it has loaded. */
  project: Project | null;
  projectKey: string;
  /** What this page was opened with; see `go`. Kept while the person is on other pages. */
  params: Record<string, string>;
  /** Opens a page, with anything it should start from. */
  go: (view: View, params?: Record<string, string>) => void;
  /** Opens a ticket's panel over the page. */
  open: (ref: string) => void;
  openDoc: (ref: string) => void;
  openRun: (ref: string) => void;
  openRelease: (id: string) => void;
  openDashboard: (id: string) => void;
  openProject: (key: string) => void;
  /** Searches with TQL on the search page. */
  runQuery: (query: string) => void;
  /** Reads the board and project again. */
  reload: () => void;
  /** Goes up when a ticket's panel closes, so a page that shows tickets can read again. */
  refresh: number;
  notes: NotificationsState;
  /** The parts of Trace this workspace can turn on and off. */
  features: FeatureSwitch[];
  onFeatures: (features: FeatureSwitch[]) => void;
  /** What the pages older than `params` were opened with. New pages use `params`. */
  releaseId: string;
  setReleaseId: (id: string) => void;
  selectProject: (key: string) => void;
  runRef: string;
  docRef: string;
  dashboardId?: string;
  query: string;
}
export type ProjectPageContext = PageContext & { project: Project };

interface PageBase {
  id: View;
  /** The name in the sidebar and above the page. */
  title: string;
  icon: string;
  /** Its name in the command menu, when the title alone isn't clear there. */
  command?: string;
  /** The API feature it belongs to. The page hides while an admin has that turned off. */
  feature?: string;
  /** Only for workspace admins. */
  adminOnly?: boolean;
  /** Only for the owner of the server, who approves sign-ups on a hosted Trace. */
  ownerOfServer?: boolean;
  /** Shown without the trail of names above it, because the page has its own heading. */
  bare?: boolean;
  /** Its line in the settings menu. */
  settings?: { label: string; order: number };
  /** Where it stands in lists. Leave gaps, so another page fits between two. */
  order: number;
}
/** A page about one project. */
export interface ProjectPage extends PageBase {
  scope: 'project';
  /** Which side of the app it is on: Work, Wiki or Test Management. */
  area: 'work' | 'tests' | 'docs';
  /** The sidebar group it is listed under. Without one it isn't in the sidebar. */
  section?: string;
  /** Hides the page from people it isn't for. */
  when?: (project: Project) => boolean;
  /** Left out only for the board, which App still draws itself. */
  render?: (c: ProjectPageContext) => ReactNode;
}
/** A page about the person or the whole workspace. */
export interface WorkspacePage extends PageBase {
  scope: 'workspace';
  render: (c: PageContext) => ReactNode;
}
export type Page = ProjectPage | WorkspacePage;

export const definePages = (...pages: Page[]) => pages;
