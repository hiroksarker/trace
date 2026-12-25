import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, ItemDetail, ItemLink, SuggestedCommit } from './api';
import { Icon } from './icons';

type Kind = ItemLink['kind'];

const KINDS: { kind: Kind; icon: string; one: string; many: string }[] = [
  { kind: 'branch', icon: 'branch', one: 'branch', many: 'branches' },
  { kind: 'commit', icon: 'commit', one: 'commit', many: 'commits' },
  { kind: 'pull_request', icon: 'pull', one: tr('pull request'), many: tr('pull requests') },
  { kind: 'build', icon: 'build', one: 'build', many: 'builds' },
  { kind: 'deployment', icon: 'deploy', one: 'deployment', many: 'deployments' },
];

const ago = (iso?: string) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return tr(`${Math.max(1, m)}m ago`);
  if (m < 60 * 24) return tr(`${Math.round(m / 60)}h ago`);
  return tr(`${Math.round(m / 1440)}d ago`);
};

/** A branch name like Jira suggests: the key, then the title in lower case words. */
export function branchName(ref: string, title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const name = `${ref}-${slug}`.slice(0, 60).replace(/-+$/, '');
  return slug ? name : ref;
}

/** Wraps text in single quotes for a shell, so a description can't break the command. */
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The task as a coding agent needs it: key, title, description, criteria, branch. */
export function agentPrompt(item: ItemDetail, ref: string, branch: string): string {
  const lines = [`Work on ${ref}: ${item.title}`];
  if (item.description) lines.push('', item.description.trim());
  if (item.criteria.length) lines.push('', 'Acceptance criteria:', ...item.criteria.map((c, i) => `${i + 1}. ${c.text}`));
  lines.push('', `Work on the branch ${branch} and start each commit message with ${ref}, so the work shows on ${ref} in Trace.`);
  return lines.join('\n');
}

/** The headline state of a group, as Jira shows it beside the count: open beats merged beats declined. */
function groupBadge(kind: Kind, links: ItemLink[]): { text: string; tone: string } | null {
  const has = (s: string) => links.filter((l) => l.state === s).length;
  if (kind === 'pull_request') {
    if (has('open')) return { text: tr(has('open') > 1 ? `${has('open')} open` : 'open'), tone: 'open' };
    if (has('draft')) return { text: tr('draft'), tone: 'draft' };
    if (has('merged')) return { text: tr('merged'), tone: 'merged' };
    return { text: tr('declined'), tone: 'closed' };
  }
  if (kind === 'build') {
    if (has('failed')) return { text: tr(`${has('failed')} failing`), tone: 'closed' };
    if (has('running')) return { text: tr('running'), tone: 'draft' };
    if (has('passed')) return { text: tr('passed'), tone: 'open' };
    return null;
  }
  if (kind === 'deployment') {
    const live = links.find((l) => l.state === 'deployed');
    if (links.some((l) => l.state === 'failed')) return { text: tr('failed'), tone: 'closed' };
    if (live) return { text: live.title, tone: 'open' };
    if (has('deploying')) return { text: tr('deploying'), tone: 'draft' };
    return null;
  }
  return null;
}

const STATE_LABEL: Record<string, string> = { closed: 'declined', pushed: '', open: 'open' };

function CopyLine({ label, text, multiline }: { label: string; text: string; multiline?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      setDone(false);
    }
  };
  return (
    <div className="dev-copy">
      <div className="meta">{label}</div>
      <div className="dev-copy-row">
        {multiline ? <pre className="mono">{text}</pre> : <code className="mono">{text}</code>}
        <button className="ghost icon-only" onClick={copy} aria-label={`Copy: ${label}`} title={done ? 'Copied' : 'Copy'}>
          <Icon name={done ? 'check' : 'copy'} />
        </button>
      </div>
    </div>
  );
}

/**
 * Jira's Development panel for one item: its branches, commits, pull requests, builds and
 * deployments at a glance, and the git commands that start work so it links itself.
 */
export function DevelopmentSection({ api, itemRef, item, onChanged }: { api: Api; itemRef: string; item: ItemDetail; onChanged?: () => void }) {
  const [open, setOpen] = useState<Kind | ''>('');
  const [action, setAction] = useState<'' | 'branch' | 'commit' | 'agent'>('');
  const [branch, setBranch] = useState(() => branchName(itemRef, item.title));
  const [github, setGithub] = useState<boolean | null>(null);
  const [suggested, setSuggested] = useState<SuggestedCommit[]>([]);
  const [linking, setLinking] = useState('');
  const [linkError, setLinkError] = useState('');

  useEffect(() => {
    api.github().then((s) => setGithub(s.configured), () => setGithub(null));
  }, [api]);
  useEffect(() => setBranch(branchName(itemRef, item.title)), [itemRef, item.title]);
  // Commits that named no item but look like this one's work, to link with one click.
  useEffect(() => {
    api.suggestedCommits(itemRef).then((r) => setSuggested(r.commits), () => setSuggested([]));
  }, [api, itemRef, item.links?.length]);

  const link = async (c: SuggestedCommit) => {
    setLinking(c.id);
    setLinkError('');
    try {
      await api.linkCommit(c.id, itemRef, c.via);
      setSuggested((all) => all.filter((x) => x.id !== c.id));
      onChanged?.();
    } catch (e) {
      setLinkError((e as Error).message);
    } finally {
      setLinking('');
    }
  };

  const links = item.links ?? [];
  const groups = KINDS.map((k) => ({ ...k, links: links.filter((l) => l.kind === k.kind) })).filter((g) => g.links.length);
  const commitMessage = `${itemRef} ${item.title}`;
  const toggle = (a: typeof action) => setAction((cur) => (cur === a ? '' : a));

  return (
    <section className="dev-panel" aria-label="Development">
      <h4>Development</h4>
      {groups.length > 0 && (
        <ul className="dev-groups">
          {groups.map((g) => {
            const badge = groupBadge(g.kind, g.links);
            const live = g.kind === 'branch' ? g.links.filter((l) => l.state !== 'deleted').length : g.links.length;
            const latest = g.links.reduce((a, l) => (l.updated_at && (!a || l.updated_at > a) ? l.updated_at : a), '' as string);
            return (
              <li key={g.kind} className={open === g.kind ? 'open' : ''}>
                <button className="dev-row" aria-expanded={open === g.kind} onClick={() => setOpen(open === g.kind ? '' : g.kind)}>
                  <Icon name={g.icon} />
                  <span className="dev-count">
                    {live} {live === 1 ? g.one : g.many}
                  </span>
                  {badge && <span className={`state ${badge.tone}`}>{badge.text}</span>}
                  <span className="spacer" />
                  {latest && <span className="meta">{ago(latest)}</span>}
                  <Icon name="chevron" className="dev-chevron" />
                </button>
                {open === g.kind && (
                  <ul className="dev-list">
                    {g.links.map((l) => (
                      <li key={l.url + l.title} className={l.state === 'deleted' ? 'gone' : ''}>
                        <a href={l.url} target="_blank" rel="noreferrer">
                          {l.kind === 'branch' || l.kind === 'deployment' ? <span className="mono">{l.title}</span> : l.title}
                        </a>
                        {l.state && STATE_LABEL[l.state] !== '' && (l.kind !== 'branch' || l.state === 'deleted') && (
                          <span className={`state ${l.state}`}>{tr(STATE_LABEL[l.state] ?? l.state)}</span>
                        )}
                        <div className="meta">
                          {l.repo}
                          {l.author ? ` · ${l.author}` : ''}
                          {l.updated_at ? ` · ${ago(l.updated_at)}` : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {suggested.length > 0 && (
        <div className="dev-suggested">
          <div className="dev-suggested-head">
            <Icon name="sparkle" /> {suggested.length === 1 ? 'A commit' : `${suggested.length} commits`} that may belong here
            <span className="meta"> · {suggested.length === 1 ? "it doesn't" : "they don't"} name {itemRef}</span>
          </div>
          <ul>
            {suggested.map((c) => (
              <li key={c.id}>
                <div className="dev-sugg-main">
                  <a href={c.url} target="_blank" rel="noreferrer">
                    {c.message.split('\n')[0]}
                  </a>
                  <div className="meta">
                    <span className="mono">{c.sha.slice(0, 7)}</span>
                    {c.branch ? ` · ${c.branch}` : ''}
                    {c.author ? ` · ${c.author}` : ''} · {ago(c.pushedAt)}
                  </div>
                  <div className="meta dev-sugg-why">
                    {c.via === 'ai' ? 'AI: ' : ''}
                    {c.reasons.slice(0, 2).join('; ')}
                    {c.betterFit && <> · fits {c.betterFit} better</>}
                  </div>
                </div>
                <button className="dev-link-btn" disabled={!!linking} onClick={() => link(c)}>
                  {linking === c.id ? 'Linking…' : 'Link'}
                </button>
              </li>
            ))}
          </ul>
          {linkError && <p className="error">{linkError}</p>}
        </div>
      )}
      {groups.length === 0 && github === false && (
        <p className="meta dev-connect">
          <Icon name="plug" /> Connect a repository in Project settings, under Repositories, and branches, commits and pull requests that mention{' '}
          {itemRef} show up here.
        </p>
      )}

      <div className="dev-actions">
        <button className={`ghost ${action === 'branch' ? 'dev-on' : ''}`} aria-expanded={action === 'branch'} onClick={() => toggle('branch')}>
          <Icon name="branch" /> Create branch <Icon name="chevron" />
        </button>
        <button className={`ghost ${action === 'commit' ? 'dev-on' : ''}`} aria-expanded={action === 'commit'} onClick={() => toggle('commit')}>
          <Icon name="commit" /> Create commit <Icon name="chevron" />
        </button>
        <button className={`ghost ${action === 'agent' ? 'dev-on' : ''}`} aria-expanded={action === 'agent'} onClick={() => toggle('agent')}>
          <Icon name="terminal" /> Open in coding tool <Icon name="chevron" />
        </button>
      </div>

      {action === 'branch' && (
        <div className="dev-pop">
          <label className="dev-field">
            <span className="meta">Branch name</span>
            <input value={branch} maxLength={100} onChange={(e) => setBranch(e.target.value.replace(/\s+/g, '-'))} spellCheck={false} />
          </label>
          <CopyLine label="Create the branch and switch to it" text={`git checkout -b ${branch || itemRef}`} />
          <CopyLine label="Push it, so it shows here" text={`git push -u origin ${branch || itemRef}`} />
          {!branch.toUpperCase().includes(itemRef) && <p className="error">Keep {itemRef} in the name, or the branch won't link.</p>}
        </div>
      )}
      {action === 'commit' && (
        <div className="dev-pop">
          <CopyLine label="Commit with the key in the message" text={`git commit -m ${shellQuote(commitMessage)}`} />
          <p className="meta">Any commit whose message mentions {itemRef} shows here once it is pushed.</p>
        </div>
      )}
      {action === 'agent' && (
        <div className="dev-pop">
          <CopyLine label="Run in Claude Code" text={`claude ${shellQuote(agentPrompt(item, itemRef, branch || itemRef))}`} multiline />
          <CopyLine label="Or paste this into any coding agent" text={agentPrompt(item, itemRef, branch || itemRef)} multiline />
        </div>
      )}
    </section>
  );
}
