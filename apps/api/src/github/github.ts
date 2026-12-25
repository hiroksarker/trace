import { createHmac, timingSafeEqual } from 'node:crypto';

/** Checks GitHub's `X-Hub-Signature-256` header against the raw request body. */
export function verifySignature(secret: string, rawBody: Buffer, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Item refs such as WEB-12 mentioned in text: titles, branch names, commit messages. */
export function findRefs(...texts: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const t of texts) {
    // Branch names use other separators (feature/web-12-checkout), so match case-insensitively.
    for (const m of (t ?? '').matchAll(/(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,7})(?![0-9])/g)) {
      out.add(`${m[1].toUpperCase()}-${Number(m[2])}`);
    }
  }
  return [...out].slice(0, 20);
}

export type LinkKind = 'pull_request' | 'commit' | 'branch' | 'build' | 'deployment';

export interface Link {
  ref: string;
  kind: LinkKind;
  externalId: string;
  url: string;
  title: string;
  state: string;
  author: string | null;
  repo: string;
}

const repoUrl = (payload: any, repo: string): string =>
  typeof payload?.repository?.html_url === 'string' ? payload.repository.html_url : `https://github.com/${repo}`;

/** A branch link for each item a branch name mentions, as Jira's Development panel lists them. */
function branchLinks(payload: any, branch: string, state: 'open' | 'deleted', author: string | null): Link[] {
  const repo: string = payload?.repository?.full_name ?? '';
  if (!branch || !repo) return [];
  return findRefs(branch).map((ref) => ({
    ref, kind: 'branch', externalId: `${repo}:${branch}`,
    url: `${repoUrl(payload, repo)}/tree/${branch.split('/').map(encodeURIComponent).join('/')}`,
    title: branch.slice(0, 300), state, author, repo,
  }));
}

/** GitHub's run status and conclusion as one build state: running, passed, failed or cancelled. */
export function buildState(status: string | null | undefined, conclusion: string | null | undefined): string {
  if (status && status !== 'completed') return 'running';
  switch (conclusion) {
    case 'success': return 'passed';
    case 'failure': case 'timed_out': case 'startup_failure': case 'action_required': return 'failed';
    case 'cancelled': return 'cancelled';
    case 'skipped': case 'neutral': case 'stale': return 'skipped';
    default: return 'running';
  }
}

/** A deployment status as one state: deploying, deployed, failed or inactive. */
export function deploymentState(state: string | null | undefined): string {
  switch (state) {
    case 'success': return 'deployed';
    case 'failure': case 'error': return 'failed';
    case 'inactive': return 'inactive';
    default: return 'deploying'; // queued, pending, in_progress
  }
}

/**
 * The build or deployment an event reports, without the item it belongs to. Builds name items through
 * their branch or commit message; both also reach items through the commit they ran on (`sha`).
 */
export function runFromEvent(event: string, payload: any): { link: Omit<Link, 'ref'>; sha: string | null; texts: string[] } | null {
  const repo: string = payload?.repository?.full_name ?? '';
  if (!repo) return null;
  if (event === 'workflow_run' && payload?.workflow_run) {
    const r = payload.workflow_run;
    const name = String(r.name ?? 'Workflow').slice(0, 200);
    return {
      // One row per workflow and branch: the latest run replaces the one before.
      link: {
        kind: 'build', externalId: `${repo}:${r.workflow_id ?? name}:${r.head_branch ?? r.head_sha}`,
        url: r.html_url, title: `${name} #${r.run_number ?? ''}`.trim(), state: buildState(r.status, r.conclusion),
        author: r.actor?.login ?? null, repo,
      },
      sha: typeof r.head_sha === 'string' ? r.head_sha.toLowerCase() : null,
      texts: [r.head_branch, r.head_commit?.message?.slice(0, 2000)],
    };
  }
  if (event === 'deployment_status' && payload?.deployment && payload?.deployment_status) {
    const d = payload.deployment;
    const st = payload.deployment_status;
    const env = String(st.environment ?? d.environment ?? 'production').slice(0, 100);
    const sha = typeof d.sha === 'string' ? d.sha.toLowerCase() : null;
    return {
      // One row per environment: the newest deployment of the item there is what counts.
      link: {
        kind: 'deployment', externalId: `${repo}:${env}`,
        url: st.environment_url || st.target_url || d.url?.replace('api.github.com/repos', 'github.com') || repoUrl(payload, repo),
        title: env, state: deploymentState(st.state), author: st.creator?.login ?? d.creator?.login ?? null, repo,
      },
      sha,
      texts: [d.ref === sha ? null : d.ref, d.description],
    };
  }
  return null;
}

/** Turns a GitHub webhook payload into item links: pull requests, commits, branches, builds, deployments. */
export function linksFromEvent(event: string, payload: any): Link[] {
  const repo: string = payload?.repository?.full_name ?? '';
  if (event === 'pull_request' && payload?.pull_request) {
    const pr = payload.pull_request;
    const state = pr.merged || pr.merged_at ? 'merged' : pr.draft ? 'draft' : pr.state; // open | closed
    const prs: Link[] = findRefs(pr.title, pr.head?.ref, pr.body?.slice(0, 2000)).map((ref) => ({
      ref, kind: 'pull_request', externalId: `${repo}#${pr.number}`, url: pr.html_url, title: String(pr.title).slice(0, 300),
      state, author: pr.user?.login ?? null, repo,
    }));
    // The head branch, for teams whose webhook started after the branch was pushed. Forks' branches live elsewhere.
    const sameRepo = !pr.head?.repo?.full_name || pr.head.repo.full_name === repo;
    const branches = sameRepo && typeof pr.head?.ref === 'string' ? branchLinks(payload, pr.head.ref, 'open', pr.user?.login ?? null) : [];
    return [...prs, ...branches];
  }
  if (event === 'push' && Array.isArray(payload?.commits)) {
    const ref: string = typeof payload?.ref === 'string' ? payload.ref : '';
    const branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : '';
    const pusher = payload?.sender?.login ?? payload?.pusher?.name ?? null;
    const branches = branchLinks(payload, branch, payload.deleted ? 'deleted' : 'open', pusher);
    const commits = payload.commits.slice(0, 50).flatMap((c: any) =>
      findRefs(c.message?.slice(0, 2000)).map((ref) => ({
        ref, kind: 'commit' as const, externalId: c.id, url: c.url,
        title: String(c.message).split('\n')[0].slice(0, 300), state: 'pushed',
        author: c.author?.username ?? c.author?.name ?? null, repo,
      })),
    );
    return [...commits, ...branches];
  }
  if ((event === 'create' || event === 'delete') && payload?.ref_type === 'branch' && typeof payload?.ref === 'string') {
    return branchLinks(payload, payload.ref, event === 'create' ? 'open' : 'deleted', payload?.sender?.login ?? null);
  }
  const run = runFromEvent(event, payload);
  if (run) return findRefs(...run.texts).map((ref) => ({ ref, ...run.link }));
  return [];
}

/** Files each pushed commit changed (GitHub lists up to 3,000 per commit). */
export function filesFromPush(payload: any): { sha: string; files: string[] }[] {
  if (!Array.isArray(payload?.commits)) return [];
  return payload.commits
    .slice(0, 50)
    .filter((c: any) => typeof c?.id === 'string')
    .map((c: any) => ({
      sha: c.id,
      files: [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])].filter((f) => typeof f === 'string'),
    }))
    .filter((c: { files: string[] }) => c.files.length);
}

export interface PushedCommit {
  sha: string;
  message: string;
  url: string;
  author: string | null;
  repo: string;
  branch: string | null;
  files: string[];
}

/** Every commit in a push, for keeping the ones that name no item. */
export function commitsFromPush(payload: any): PushedCommit[] {
  if (!Array.isArray(payload?.commits)) return [];
  const repo: string = payload?.repository?.full_name ?? '';
  const ref: string = typeof payload?.ref === 'string' ? payload.ref : '';
  const branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
  return payload.commits
    .slice(0, 50)
    .filter((c: any) => typeof c?.id === 'string' && typeof c?.url === 'string')
    .map((c: any) => ({
      sha: c.id.toLowerCase(),
      message: String(c.message ?? '').slice(0, 2000),
      url: c.url,
      author: c.author?.username ?? c.author?.name ?? null,
      repo,
      branch,
      files: [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])].filter((f) => typeof f === 'string').slice(0, 300),
    }));
}

/**
 * Past work, read from GitHub's REST API instead of a webhook: the same links a webhook would
 * have made for these pull requests, branches and commits. `repository` is GitHub's repository object.
 */
export function linksFromHistory(
  repository: { full_name: string; html_url?: string; default_branch?: string },
  past: { pulls?: any[]; branches?: any[]; commits?: any[] },
): Link[] {
  const out: Link[] = [];
  for (const pr of past.pulls ?? []) out.push(...linksFromEvent('pull_request', { pull_request: pr, repository }));
  for (const b of past.branches ?? []) {
    if (typeof b?.name === 'string') out.push(...linksFromEvent('create', { ref_type: 'branch', ref: b.name, repository }));
  }
  const commits = (past.commits ?? [])
    .filter((c: any) => typeof c?.sha === 'string')
    .map((c: any) => ({
      id: c.sha,
      url: c.html_url ?? `${repository.html_url ?? `https://github.com/${repository.full_name}`}/commit/${c.sha}`,
      message: String(c.commit?.message ?? ''),
      author: { username: c.author?.login ?? null, name: c.commit?.author?.name ?? null },
    }));
  // linksFromEvent reads 50 commits per push, as GitHub sends them; history comes in bigger pages.
  for (let i = 0; i < commits.length; i += 50) {
    out.push(...linksFromEvent('push', { commits: commits.slice(i, i + 50), repository }).filter((l) => l.kind === 'commit'));
  }
  return out;
}
