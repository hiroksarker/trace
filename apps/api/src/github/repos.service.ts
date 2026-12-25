import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { SecretBox } from '../common/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { linksFromHistory } from './github.js';
import { LinkerService } from './linker.service.js';
import { projectByKey } from '../projects/projects.service.js';
import {
  HOOK_EVENTS,
  healthOf,
  isTunnelUrl,
  movedToTunnel,
  parseTarget,
  reachableFromGithub,
  canControlTunnels,
  readTunnel,
  ssoUrlOf,
  webhookUrl,
  type HookView,
} from './repos.js';

/**
 * GitHub's REST API; TRACE_GITHUB_API_URL points it at GitHub Enterprise Server or a stand-in for tests.
 * Not GITHUB_API_URL: GitHub Actions sets that on every runner and a workflow can't override it.
 */
const apiBase = () => (process.env.TRACE_GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const publicUrl = () => (process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, '');

class GithubError extends Error {
  /** Set when the organization uses SAML single sign-on and the token must be authorized for it first. */
  ssoUrl: string | null = null;
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** One call to GitHub with a person's token. Errors carry GitHub's status and its own words. */
async function gh<T = any>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'trace-app',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GithubError(502, 'Trace could not reach GitHub. Try again in a minute.');
  }
  if (res.status === 204) return undefined as T;
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const extra = Array.isArray(data?.errors) ? data.errors.map((e: any) => e?.message).filter(Boolean).join('; ') : '';
    const err = new GithubError(res.status, [data?.message, extra].filter(Boolean).join(': ') || `GitHub answered ${res.status}`);
    err.ssoUrl = ssoUrlOf(res.headers.get('x-github-sso'));
    throw err;
  }
  return data as T;
}

/**
 * The organization uses SAML single sign-on and the token isn't authorized for it. The answer
 * carries GitHub's own authorize link as `ssoUrl`, so the page can offer it as a button.
 */
function ssoRefusal(err: GithubError, name: string): HttpException {
  const org = name.split('/')[0];
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    ssoUrl: err.ssoUrl,
    message:
      `${org} uses single sign-on (SSO), and this token isn't authorized for it yet. Authorize it: open the link, ` +
      `sign in with ${org}'s SSO, then connect again. (On GitHub's token page this is Configure SSO > Authorize.)`,
  });
}

/** GitHub's refusals in words a person can act on. */
function explain(err: unknown, repo: string): HttpException {
  if (!(err instanceof GithubError)) throw err;
  if (err.ssoUrl) return ssoRefusal(err, repo);
  if (err.status === 401) return new BadRequestException('GitHub did not accept that token. Check that you copied all of it and that it has not expired.');
  if (err.status === 404) {
    return new BadRequestException(
      `GitHub can't find ${repo} with that token. Check the name, and give the token access to this repository.`,
    );
  }
  if (err.status === 403) {
    return new BadRequestException(
      `The token can't manage webhooks on ${repo}. Give it the repository permission "Webhooks: Read and write" (fine-grained) or the admin:repo_hook scope (classic). You need to be an admin of the repository.`,
    );
  }
  if (err.status === 422) return new BadRequestException(`GitHub refused the webhook: ${err.message}`);
  return new HttpException(err.message, err.status >= 500 ? 502 : err.status);
}

/**
 * The same for an organization. When the token can't manage organization webhooks, the answer
 * says so with `pickRepos`, so the page can offer to connect the organization's repositories one by one.
 */
function explainOrg(err: unknown, org: string): HttpException {
  if (!(err instanceof GithubError)) throw err;
  if (err.ssoUrl) return ssoRefusal(err, org);
  if (err.status === 401) return new BadRequestException('GitHub did not accept that token. Check that you copied all of it and that it has not expired.');
  if (err.status === 403 || err.status === 404) {
    return new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      pickRepos: true,
      message:
        `The token can't manage ${org}'s organization webhooks. Give it the organization permission "Webhooks: Read and write" ` +
        `(a fine-grained token with ${org} as its resource owner) or the admin:org_hook scope (classic); only organization owners can. ` +
        `Or connect some of ${org}'s repositories instead.`,
    });
  }
  if (err.status === 422) return new BadRequestException(`GitHub refused the webhook: ${err.message}`);
  return new HttpException(err.message, err.status >= 500 ? 502 : err.status);
}

/** Where a connected repository's or organization's webhooks live in GitHub's API. */
const hooksOf = (r: { kind?: string; repo: string }) => (r.kind === 'org' ? `/orgs/${r.repo}/hooks` : `/repos/${r.repo}/hooks`);

interface RepoRow {
  id: string;
  kind: 'repo' | 'org';
  project_id: string;
  repo: string;
  hook_id: string;
  webhook_url: string;
  token_enc: string;
  last_delivery_at: Date | null;
}

@Injectable()
export class ReposService implements OnModuleInit, OnModuleDestroy {
  private readonly box = SecretBox.fromEnv();
  private readonly log = new Logger('Repositories');
  private timer: NodeJS.Timeout | null = null;
  private following: Promise<number> | null = null;

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly linker: LinkerService) {}

  /** With Trace's tunnel set up, webhooks follow its address when the tunnel restarts with a new one. */
  onModuleInit() {
    if (!process.env.TRACE_TUNNEL_METRICS?.trim()) return;
    this.timer = setInterval(() => void this.followTunnel().catch((e) => this.log.warn(`tunnel: ${(e as Error).message}`)), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Moves every webhook that points at an older address of Trace's tunnel to its current one.
   * Quick tunnels get a new address each time they start, and GitHub would keep posting to the old one.
   */
  async followTunnel(): Promise<number> {
    if (this.following) return this.following;
    this.following = (async () => {
      const tunnel = await readTunnel();
      if (tunnel.state !== 'ready' || !this.box) return 0;
      const { rows } = await this.db.query(
        `SELECT r.*, s.secret_enc FROM project_repositories r JOIN github_settings s ON s.workspace_id = r.workspace_id
         WHERE r.webhook_url LIKE '%.trycloudflare.com/%'`,
      );
      let moved = 0;
      for (const r of rows) {
        if (!isTunnelUrl(r.webhook_url) || r.webhook_url.startsWith(`${tunnel.url}/`)) continue;
        const url = movedToTunnel(r.webhook_url, tunnel.url);
        try {
          await gh(this.box.open(r.token_enc), 'PATCH', `${hooksOf(r)}/${r.hook_id}`, this.hookConfig(url, this.box.open(r.secret_enc)));
          await this.db.query(`UPDATE project_repositories SET webhook_url = $2 WHERE id = $1`, [r.id, url]);
          moved++;
        } catch {
          await this.db.query(
            `UPDATE project_repositories SET health = 'failing', health_detail = $2 WHERE id = $1`,
            [r.id, `Trace's tunnel has a new address, ${tunnel.url}, and Trace could not move this webhook to it. Connect again with a new token.`],
          );
        }
      }
      if (moved) this.log.log(`moved ${moved} webhook(s) to ${tunnel.url}`);
      return moved;
    })().finally(() => (this.following = null));
    return this.following;
  }

  private needBox(): SecretBox {
    if (!this.box) throw new ServiceUnavailableException('set TRACE_SECRET_KEY on the server to connect GitHub');
    return this.box;
  }

  /** The workspace's webhook secret, made now if GitHub was never connected. */
  private async secret(ctx: RequestContext): Promise<string> {
    const box = this.needBox();
    const { rows } = await this.db.query('SELECT secret_enc FROM github_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    if (rows[0]) return box.open(rows[0].secret_enc);
    const secret = randomBytes(24).toString('base64url');
    await this.db.query(
      `INSERT INTO github_settings (workspace_id, secret_enc, updated_by) VALUES ($1, $2, $3) ON CONFLICT (workspace_id) DO NOTHING`,
      [ctx.workspaceId, box.seal(secret), ctx.actor],
    );
    // Another request may have made one first; use whichever is stored.
    const { rows: again } = await this.db.query('SELECT secret_enc FROM github_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    return box.open(again[0].secret_enc);
  }

  private hookConfig(url: string, secret: string) {
    return { name: 'web', active: true, events: [...HOOK_EVENTS], config: { url, content_type: 'json', secret, insecure_ssl: '0' } };
  }

  private view(r: any) {
    return {
      id: r.id,
      kind: r.kind ?? 'repo',
      repo: r.repo,
      htmlUrl: r.html_url ?? `https://github.com/${r.repo}`,
      defaultBranch: r.default_branch,
      webhookUrl: r.webhook_url,
      hookId: Number(r.hook_id),
      health: r.health,
      healthDetail: r.health_detail,
      checkedAt: r.checked_at,
      lastDeliveryAt: r.last_delivery_at,
      lastEvent: r.last_event,
      backfill: r.backfill_state ? { state: r.backfill_state, detail: r.backfill_detail, at: r.backfill_at } : null,
      connectedBy: r.connected_by,
      connectedAt: r.connected_at,
    };
  }

  async list(ctx: RequestContext, key: string) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const read = () => this.db.query('SELECT * FROM project_repositories WHERE project_id = $1 ORDER BY kind DESC, repo', [project.id]);
    let { rows } = await read();
    const suggested = webhookUrl(publicUrl(), ctx.workspaceId);
    const tunnel = await readTunnel();
    if (tunnel.state === 'ready' && rows.some((r) => isTunnelUrl(r.webhook_url) && !r.webhook_url.startsWith(`${tunnel.url}/`))) {
      if (await this.followTunnel()) ({ rows } = await read());
    }
    return {
      serverReady: this.box !== null,
      webhookUrl: suggested,
      reachable: reachableFromGithub(suggested),
      tunnel: { ...tunnel, control: canControlTunnels() },
      events: [...HOOK_EVENTS],
      repositories: rows.map((r) => this.view(r)),
    };
  }

  /**
   * Makes (or takes over) the webhook with every event Trace reads, and remembers it. Takes a
   * repository, or an organization: one organization webhook covers all of its repositories.
   */
  async connect(ctx: RequestContext, key: string, input: { repo: string; token: string; baseUrl?: string }) {
    const box = this.needBox();
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const target = parseTarget(input.repo);
    if (!target) {
      throw new BadRequestException('Enter a repository as owner/name (such as acme/shop) or an organization (such as acme), or paste its GitHub link.');
    }
    const token = input.token.trim();
    const url = webhookUrl(input.baseUrl?.trim() || publicUrl(), ctx.workspaceId);
    if (!/^https?:\/\//.test(url)) throw new BadRequestException('The Trace address must start with https://');

    const { rows: taken } = await this.db.query(
      `SELECT p.key FROM project_repositories r JOIN projects p ON p.id = r.project_id
       WHERE r.workspace_id = $1 AND lower(r.repo) = lower($2)`,
      [ctx.workspaceId, target.name],
    );
    if (taken[0] && taken[0].key !== project.key) throw new ConflictException(`${target.name} is already connected to project ${taken[0].key}.`);

    let full: string;
    let htmlUrl: string | null;
    let defaultBranch: string | null = null;
    let hook: any;
    if (target.kind === 'org') {
      try {
        const org = await gh(token, 'GET', `/orgs/${target.name}`);
        full = String(org.login ?? target.name);
        htmlUrl = org.html_url ?? `https://github.com/${full}`;
      } catch (err) {
        if (err instanceof GithubError && err.status === 404) {
          // A personal account has no organization webhooks; its repositories each need their own.
          const user = await gh(token, 'GET', `/users/${target.name}`).catch(() => null);
          if (user?.type === 'User') {
            throw new BadRequestException({
              statusCode: 400, error: 'Bad Request', pickRepos: true,
              message: `${target.name} is a personal account, not an organization. Connect one of its repositories, such as ${target.name}/app.`,
            });
          }
          throw new BadRequestException(`GitHub can't find the organization ${target.name}. Check the name, or connect a repository as owner/name.`);
        }
        throw explainOrg(err, target.name);
      }
      try {
        hook = await this.upsertHook(ctx, token, { kind: 'org', repo: full }, url);
      } catch (err) {
        throw explainOrg(err, full);
      }
    } else {
      try {
        const info = await gh(token, 'GET', `/repos/${target.name}`);
        full = String(info.full_name ?? target.name);
        htmlUrl = info.html_url ?? null;
        defaultBranch = info.default_branch ?? null;
        hook = await this.upsertHook(ctx, token, { kind: 'repo', repo: full }, url);
      } catch (err) {
        throw explain(err, target.name);
      }
    }

    const { rows } = await this.db.query(
      `INSERT INTO project_repositories (workspace_id, project_id, repo, hook_id, webhook_url, token_enc, html_url, default_branch, connected_by, kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (workspace_id, repo) DO UPDATE SET hook_id = $4, webhook_url = $5, token_enc = $6, html_url = $7,
         default_branch = $8, connected_by = $9, connected_at = now(), health = 'waiting', health_detail = NULL, kind = $10
       RETURNING *`,
      [ctx.workspaceId, project.id, full, hook.id, url, box.seal(token), htmlUrl, defaultBranch, ctx.actor, target.kind],
    );
    await this.audit.record({
      workspaceId: ctx.workspaceId, action: 'github.repo_connected', target: full,
      details: { project: project.key, hookId: hook.id, kind: target.kind },
    });
    // GitHub pings a new webhook by itself; a reused one gets a ping so the page can show it working.
    const view = await this.check(ctx, key, rows[0].id, { ping: true });
    // The webhook only sees what happens from now on; bring in the last 90 days too.
    return this.backfill(ctx, key, rows[0].id).catch(() => view);
  }

  /** Reuses a webhook already pointing at Trace (made by hand, or by an earlier connect) instead of adding a second. */
  private async upsertHook(ctx: RequestContext, token: string, at: { kind: 'repo' | 'org'; repo: string }, url: string) {
    const secret = await this.secret(ctx);
    const hooks: any[] = await gh(token, 'GET', `${hooksOf(at)}?per_page=100`);
    const { rows: before } = await this.db.query(
      'SELECT hook_id FROM project_repositories WHERE workspace_id = $1 AND lower(repo) = lower($2)',
      [ctx.workspaceId, at.repo],
    );
    const existing = hooks.find((h) => h?.config?.url === url) ?? hooks.find((h) => before[0] && String(h?.id) === String(before[0].hook_id));
    return existing
      ? gh(token, 'PATCH', `${hooksOf(at)}/${existing.id}`, this.hookConfig(url, secret))
      : gh(token, 'POST', hooksOf(at), this.hookConfig(url, secret));
  }

  /**
   * An organization's (or person's) repositories the token can see, for picking several to
   * connect one by one when the token can't make an organization webhook. Up to 100, latest pushed first.
   */
  async browse(ctx: RequestContext, key: string, input: { owner: string; token: string }) {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const owner = parseTarget(input.owner)?.name.split('/')[0];
    if (!owner) throw new BadRequestException('Enter an organization such as acme, or its GitHub link.');
    const token = input.token.trim();
    let repos: any[];
    try {
      repos = await gh(token, 'GET', `/orgs/${owner}/repos?per_page=100&sort=pushed`).catch(async (err) => {
        if (err instanceof GithubError && err.status === 404) return gh(token, 'GET', `/users/${owner}/repos?per_page=100&sort=pushed`);
        throw err;
      });
    } catch (err) {
      throw explain(err, owner);
    }
    const { rows } = await this.db.query(
      `SELECT lower(r.repo) AS repo, p.key FROM project_repositories r JOIN projects p ON p.id = r.project_id WHERE r.workspace_id = $1`,
      [ctx.workspaceId],
    );
    const connected = new Map(rows.map((r) => [r.repo, r.key]));
    return {
      owner,
      repositories: repos.map((r) => ({
        fullName: String(r.full_name),
        private: !!r.private,
        archived: !!r.archived,
        // Without admin rights the token can't add a webhook; GitHub reports this per repository.
        admin: r.permissions ? !!r.permissions.admin : null,
        pushedAt: r.pushed_at ?? null,
        connectedTo: connected.get(String(r.full_name).toLowerCase()) ?? null,
        here: connected.get(String(r.full_name).toLowerCase()) === project.key,
      })),
    };
  }

  private async row(ctx: RequestContext, key: string, id: string): Promise<RepoRow> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT * FROM project_repositories WHERE id::text = $1 AND project_id = $2', [id, project.id]);
    if (!rows[0]) throw new NotFoundException('that repository is not connected to this project');
    return rows[0];
  }

  /**
   * Asks GitHub how the webhook is doing and repairs what it can: the secret, the events and
   * the address go back to what Trace expects. With `ping`, GitHub also sends a test delivery.
   */
  async check(ctx: RequestContext, key: string, id: string, opts: { ping?: boolean } = {}) {
    const box = this.needBox();
    const r = await this.row(ctx, key, id);
    const token = box.open(r.token_enc);
    let hook: HookView | 'missing' | 'token';
    let ssoUrl: string | null = null;
    try {
      await gh(token, 'PATCH', `${hooksOf(r)}/${r.hook_id}`, this.hookConfig(r.webhook_url, await this.secret(ctx)));
      if (opts.ping) {
        await gh(token, 'POST', `${hooksOf(r)}/${r.hook_id}/pings`);
        await new Promise((ok) => setTimeout(ok, 1500)); // GitHub delivers the ping within a second or so
      }
      hook = await gh<HookView>(token, 'GET', `${hooksOf(r)}/${r.hook_id}`);
    } catch (err) {
      if (!(err instanceof GithubError)) throw err;
      if (err.ssoUrl) {
        hook = 'token';
        ssoUrl = err.ssoUrl;
      } else if (err.status === 404) hook = 'missing';
      else if (err.status === 401 || err.status === 403) hook = 'token';
      else throw r.kind === 'org' ? explainOrg(err, r.repo) : explain(err, r.repo);
    }
    const { rows: fresh } = await this.db.query('SELECT last_delivery_at FROM project_repositories WHERE id = $1', [r.id]);
    const { health, detail: plain } = healthOf(hook, fresh[0]?.last_delivery_at ?? null);
    const detail = ssoUrl
      ? `${r.repo.split('/')[0]} uses single sign-on and the saved token isn't authorized for it. Authorize it at ${ssoUrl}, then check again.`
      : plain;
    const { rows } = await this.db.query(
      `UPDATE project_repositories SET health = $2, health_detail = $3, checked_at = now() WHERE id = $1 RETURNING *`,
      [r.id, health, detail],
    );
    return this.view(rows[0]);
  }

  /**
   * Brings in past work: pull requests, branches and commits from before the webhook existed,
   * linked to the items they name (Jira keys included), as if each had been delivered. Runs in
   * the background; the repository's row says how far it got.
   */
  async backfill(ctx: RequestContext, key: string, id: string, input: { days?: number } = {}) {
    const box = this.needBox();
    const r: any = await this.row(ctx, key, id);
    const fresh = r.backfill_state === 'running' && r.backfill_at && Date.now() - new Date(r.backfill_at).getTime() < 30 * 60_000;
    if (!fresh) {
      const days = Math.min(365, Math.max(1, Math.round(Number(input.days) || 90)));
      await this.db.query(
        `UPDATE project_repositories SET backfill_state = 'running', backfill_detail = $2, backfill_at = now() WHERE id = $1`,
        [r.id, `Reading the last ${days} days from GitHub…`],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'github.backfill_started', target: r.repo, details: { project: key.toUpperCase(), days } });
      void this.runBackfill(ctx.workspaceId, r, box.open(r.token_enc), days).catch(async (err) => {
        this.log.warn(`backfill ${r.repo}: ${(err as Error).message}`);
        await this.db.query(
          `UPDATE project_repositories SET backfill_state = 'failed', backfill_detail = $2, backfill_at = now() WHERE id = $1`,
          [r.id, err instanceof GithubError && err.ssoUrl
            ? `GitHub asks for this token to be authorized for single sign-on first: ${err.ssoUrl}`
            : `Trace could not read past work from GitHub: ${(err as Error).message}`],
        );
      });
    }
    const { rows } = await this.db.query('SELECT * FROM project_repositories WHERE id = $1', [r.id]);
    return this.view(rows[0]);
  }

  /** Every page of a GitHub list, up to `max` pages of 100, stopping early when `enough` says so. */
  private async pages(token: string, path: string, max: number, enough?: (page: any[]) => boolean): Promise<any[]> {
    const out: any[] = [];
    for (let page = 1; page <= max; page++) {
      const batch: any[] = await gh(token, 'GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      if (!Array.isArray(batch)) break;
      out.push(...batch);
      if (batch.length < 100 || enough?.(batch)) break;
    }
    return out;
  }

  private async runBackfill(workspaceId: string, r: RepoRow, token: string, days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const recent = (at: unknown) => typeof at === 'string' && new Date(at) >= since;
    const note = (detail: string) => this.db.query('UPDATE project_repositories SET backfill_detail = $2 WHERE id = $1', [r.id, detail]);
    const repos: any[] = r.kind === 'org'
      ? (await this.pages(token, `/orgs/${r.repo}/repos?sort=pushed&direction=desc`, 10, (b) => !recent(b[b.length - 1]?.pushed_at)))
          .filter((x) => !x.archived && recent(x.pushed_at))
      : [await gh(token, 'GET', `/repos/${r.repo}`)];
    const total = { pulls: 0, branches: 0, commits: 0, linked: 0, added: 0 };
    const items = new Set<string>();
    const failed: string[] = [];
    for (const [i, repo] of repos.entries()) {
      const name = String(repo.full_name);
      if (repos.length > 1) await note(`Reading ${name} (${i + 1} of ${repos.length})…`);
      try {
        const pulls = (await this.pages(token, `/repos/${name}/pulls?state=all&sort=updated&direction=desc`, 10, (b) => !recent(b[b.length - 1]?.updated_at)))
          .filter((p) => recent(p.updated_at));
        const branches = await this.pages(token, `/repos/${name}/branches`, 10);
        const commits = await this.pages(token, `/repos/${name}/commits?since=${encodeURIComponent(since.toISOString())}`, 10);
        const res = await this.linker.apply(workspaceId, linksFromHistory(repo, { pulls, branches, commits }), { quiet: true });
        total.pulls += pulls.length;
        total.branches += branches.length;
        total.commits += commits.length;
        total.linked += res.linked;
        total.added += res.added;
        res.items.forEach((x) => items.add(x));
      } catch (err) {
        if (err instanceof GithubError && (err.ssoUrl || err.status === 401)) throw err; // the token itself; no repository will work
        failed.push(name);
      }
    }
    const where = r.kind === 'org' ? `${repos.length} ${repos.length === 1 ? 'repository' : 'repositories'} pushed to` : 'the repository';
    const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
    const detail =
      `Read ${where} in the last ${days} days: ${n(total.pulls, 'pull request', 'pull requests')}, ${n(total.branches, 'branch', 'branches')}, ` +
      `${n(total.commits, 'commit', 'commits')}. ` +
      (items.size
        ? `Linked to ${n(items.size, 'item', 'items')} (${n(total.added, 'new link', 'new links')}).`
        : 'None of them named an item here.') +
      (failed.length ? ` Could not read ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : '');
    await this.db.query(
      `UPDATE project_repositories SET backfill_state = 'done', backfill_detail = $2, backfill_at = now() WHERE id = $1`,
      [r.id, detail],
    );
  }

  /** Removes the webhook from GitHub (if it is still there and the token still works) and forgets the repository. */
  async disconnect(ctx: RequestContext, key: string, id: string) {
    const box = this.needBox();
    const r = await this.row(ctx, key, id);
    let removedFromGithub = true;
    try {
      await gh(box.open(r.token_enc), 'DELETE', `${hooksOf(r)}/${r.hook_id}`);
    } catch (err) {
      if (!(err instanceof GithubError)) throw err;
      removedFromGithub = err.status === 404; // already gone
    }
    await this.db.query('DELETE FROM project_repositories WHERE id = $1', [r.id]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'github.repo_disconnected', target: r.repo, details: { project: key.toUpperCase(), removedFromGithub } });
    return { ok: true, removedFromGithub };
  }

  /** Called for every signed delivery, so the page can say when the repository or organization last sent something. */
  async recordDelivery(workspaceId: string, repo: string, event: string, org?: string) {
    const owner = org || (repo.includes('/') ? repo.split('/')[0] : '');
    if (!repo && !owner) return;
    await this.db.query(
      `UPDATE project_repositories SET last_delivery_at = now(), last_event = $3,
         health = CASE WHEN health IN ('waiting', 'failing') THEN 'healthy' ELSE health END,
         health_detail = CASE WHEN health IN ('waiting', 'failing') THEN NULL ELSE health_detail END
       WHERE workspace_id = $1
         AND ((kind = 'repo' AND lower(repo) = lower($2)) OR (kind = 'org' AND lower(repo) = lower($4)))`,
      [workspaceId, repo, event, owner],
    );
  }

  /** After a new secret, every webhook Trace made gets it too, so connected repositories keep working. */
  async pushSecret(workspaceId: string, secret: string): Promise<{ updated: number; failed: string[] }> {
    if (!this.box) return { updated: 0, failed: [] };
    const { rows } = await this.db.query('SELECT * FROM project_repositories WHERE workspace_id = $1', [workspaceId]);
    const failed: string[] = [];
    for (const r of rows) {
      try {
        await gh(this.box.open(r.token_enc), 'PATCH', `${hooksOf(r)}/${r.hook_id}`, this.hookConfig(r.webhook_url, secret));
      } catch {
        failed.push(r.repo);
        await this.db.query(
          `UPDATE project_repositories SET health = 'failing', health_detail = $2 WHERE id = $1`,
          [r.id, 'Trace made a new webhook secret but could not give it to this webhook. Check again, or connect again with a new token.'],
        );
      }
    }
    return { updated: rows.length - failed.length, failed };
  }
}
