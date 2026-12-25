/** A release as Jira's Releases page lists a version: status, driver, progress, dates and description. */
export interface ReleaseRow {
  id: string;
  name: string;
  /** unreleased, released or archived: the three groups of the list. */
  status: 'unreleased' | 'released' | 'archived';
  released: boolean;
  archived: boolean;
  start_date: string | null;
  release_date: string | null;
  description: string;
  driver: { id: string; name: string; email: string } | null;
  /** The driver's name in Jira, when that person isn't a member here. */
  jira_driver: string | null;
  /** Work items in the release by status category, as the progress bar shows them. */
  progress: { todo: number; inProgress: number; done: number; total: number };
  /** Unreleased with its release date already past, which Jira flags. */
  overdue: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toRow(r: Record<string, any>): ReleaseRow {
  const released = r.status === 'released';
  return {
    id: r.id, name: r.name, released, archived: !!r.archived,
    status: r.archived ? 'archived' : released ? 'released' : 'unreleased',
    start_date: r.start_date ?? null, release_date: r.release_date ?? null, description: r.description ?? '',
    driver: r.driver_id ? { id: r.driver_id, name: r.driver_name, email: r.driver_email } : null,
    jira_driver: r.driver_id ? null : (r.driver_name_jira ?? null),
    progress: { todo: r.todo ?? 0, inProgress: r.in_progress ?? 0, done: r.done ?? 0, total: r.total ?? 0 },
    overdue: !released && !r.archived && !!r.past,
  };
}

const GROUP = { unreleased: 0, released: 1, archived: 2 } as const;

/**
 * Jira's order: unreleased, then released, then archived; inside each, newest version first.
 * "Newest" is Jira's own sequence for versions synced from Jira (`position`, higher is newer);
 * releases made in Trace have none and sit above them, latest made first.
 */
export function releaseOrder(
  a: Pick<ReleaseRow, 'status'> & { position: number | null; created: number },
  b: Pick<ReleaseRow, 'status'> & { position: number | null; created: number },
): number {
  if (a.status !== b.status) return GROUP[a.status] - GROUP[b.status];
  if ((a.position === null) !== (b.position === null)) return a.position === null ? -1 : 1;
  if (a.position !== null && b.position !== null && a.position !== b.position) return b.position - a.position;
  return b.created - a.created;
}
