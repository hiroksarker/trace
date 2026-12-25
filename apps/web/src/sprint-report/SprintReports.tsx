import { tr } from '../i18n';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { can, GOAL_OUTCOME_LABELS, type Api, type Project, type ReportColumn, type ReportEntry, type ReportTeam, type SprintReportPage } from '../api';
import { shortDay } from '../Backlog';
import { Icon } from '../icons';
import { Priority } from '../ui';
import {
  capacityLines, cell, COLUMN_LABELS, copyReport, delta, groupPoints, lastGroups, lastLine, num, OUTCOME_LABELS, OVERVIEW_HEAD, overviewRow, percent, planGroups, teamName,
  SECTION_LABELS, signed,
} from './model';
import { ReportDialog } from './ReportDialog';

/** Copies tables and their plain text. The older way covers a Trace opened over plain http, where the clipboard API is off. */
async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    const fill = (e: ClipboardEvent) => {
      e.clipboardData?.setData('text/html', html);
      e.clipboardData?.setData('text/plain', text);
      e.preventDefault();
    };
    document.addEventListener('copy', fill);
    const done = document.execCommand('copy');
    document.removeEventListener('copy', fill);
    return done;
  }
}

const STATE_LABELS = { active: tr('Running'), future: tr('Planned'), closed: tr('Complete') };

/**
 * Sprint reports that fill themselves in: for each team its velocity, what the last sprint left
 * over, its capacity and the plan. A report follows the tickets until its sprint closes, then stays.
 */
export function SprintReports({ api, project, onOpen, onBacklog, refresh }: {
  api: Api;
  project: Project;
  onOpen: (ref: string) => void;
  onBacklog: () => void;
  refresh: number;
}) {
  const key = project.key;
  const canManage = can(project, 'manage_releases');
  const [page, setPage] = useState<SprintReportPage | null>(null);
  const [sprint, setSprint] = useState('');
  const [team, setTeam] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<'teams' | 'report' | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  // `project` is loaded again on every live change, so the report follows the board.
  const load = useCallback(() => {
    let gone = false;
    api.sprintReports(key, sprint || undefined).then((p) => !gone && (setPage(p), setError('')), (e) => !gone && setError((e as Error).message));
    return () => {
      gone = true;
    };
  }, [api, key, sprint]);
  useEffect(load, [load, project, refresh]);

  if (!page) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const { report, settings, kept } = page;
  const dialog = editing && (
    <ReportDialog api={api} projectKey={key} page={page} tab={editing} onTab={setEditing} onClose={() => (setEditing(null), load())} />
  );
  if (!report) {
    return (
      <div className="empty-state">
        <span className="empty-icon"><Icon name="breakdown" /></span>
        <h3>No sprints yet</h3>
        <p className="meta">Plan a sprint in the backlog and its report appears here by itself.</p>
        <button className="primary" onClick={onBacklog}>Open the backlog</button>
      </div>
    );
  }

  const shown = report.teams.filter((t) => !team || (t.teamId ?? 'none') === team);
  const teams = shown.length ? shown : report.teams;
  const copy = async () => {
    const { html, text } = copyReport(page, teams, window.location.origin);
    if (await copyRich(html, text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else setError(tr('The browser did not allow copying. Print or PDF works everywhere.'));
  };
  const change = async (work: () => Promise<SprintReportPage>) => {
    setBusy(true);
    try {
      setPage(await work());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const s = report.sprint;

  return (
    <div className="sr">
      <div className="board-tools sr-tools">
        <select aria-label="Sprint" value={s.id} onChange={(e) => setSprint(e.target.value)}>
          {(['active', 'future', 'closed'] as const).map((state) => {
            const list = page.sprints.filter((x) => x.state === state);
            return list.length > 0 && (
              <optgroup key={state} label={STATE_LABELS[state]}>
                {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </optgroup>
            );
          })}
        </select>
        {report.teams.length > 1 && (
          <div className="seg sr-teams" role="radiogroup" aria-label="Team">
            {[{ id: '', name: tr('All teams') }, ...report.teams.map((t) => ({ id: t.teamId ?? 'none', name: teamName(t) }))].map((t) => (
              <button key={t.id} role="radio" aria-checked={team === t.id} className={team === t.id ? 'on' : ''} onClick={() => setTeam(t.id)}>{t.name}</button>
            ))}
          </div>
        )}
        <span className="spacer" />
        <button className="ghost" onClick={() => void copy()} title="Copies tables that paste into Confluence, Google Docs or an email">
          <Icon name={copied ? 'check' : 'copy'} /> {copied ? 'Copied' : 'Copy for Confluence'}
        </button>
        <button className="ghost" onClick={() => window.print()}><Icon name="download" /> Print or PDF</button>
        {canManage && <button onClick={() => setEditing('teams')}><Icon name="gear" /> Teams and layout</button>}
      </div>
      {error && <p className="error">{error}</p>}

      <header className="sr-head">
        <h2>{s.name}</h2>
        <span className={`sr-state ${s.state}`}>{STATE_LABELS[s.state]}</span>
        {(s.startsOn || s.endsOn) && <span className="meta">{shortDay(s.startsOn)} – {shortDay(s.endsOn)}</span>}
        <span className="spacer" />
        <span className="meta">
          {kept ? `Kept as it was on ${shortDay(kept.at.slice(0, 10))}` : s.state === 'closed' ? 'Worked out from the tickets as they are now' : 'Updates itself from the tickets'}
          {s.state === 'closed' && canManage && (
            <button className="link sr-screen" disabled={busy} title="Works it out again with today's teams and tickets, and keeps that" onClick={() => void change(() => api.rebuildSprintReport(key, s.id))}>
              {kept ? 'Rebuild' : 'Keep it'}
            </button>
          )}
        </span>
        {s.goal && <p className="sr-goal"><b>Goal</b> {s.goal}{s.goalOutcome && <span className="meta"> · {GOAL_OUTCOME_LABELS[s.goalOutcome]}</span>}</p>}
      </header>

      {!page.teams.length && (
        <div className="sr-setup sr-screen">
          <Icon name="user" />
          <p>This report covers the whole project. Add your teams and each one gets its own velocity, capacity and plan.</p>
          {canManage && <button className="primary" onClick={() => setEditing('teams')}>Add teams</button>}
        </div>
      )}

      {teams.length > 1 && (
        <section className="tile sr-overview">
          <h3>All teams</h3>
          <div className="sr-scroll">
            <table className="flow-table">
              <thead><tr>{OVERVIEW_HEAD.map((h, i) => <th key={h} className={i ? 'num' : ''}>{h}</th>)}</tr></thead>
              <tbody>
                {teams.map((t) => (
                  <tr key={t.teamId ?? 'none'}>
                    {overviewRow(t).map((v, i) => (
                      <td key={i} className={`${i ? 'num' : ''}${i === 6 && (t.capacity.remaining.planned ?? 0) < 0 ? ' warn' : ''}`}>
                        {i ? v : <button className="link" onClick={() => setTeam(t.teamId ?? 'none')}>{v}</button>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="meta">
            {report.total.items} tickets, {num(report.total.points)} points in all.
            {report.shared.length > 0 && ` ${report.shared.length === 1 ? '1 ticket counts' : `${report.shared.length} tickets count`} for more than one team: ${report.shared.slice(0, 5).join(', ')}${report.shared.length > 5 ? '…' : ''}.`}
          </p>
        </section>
      )}

      {teams.map((t) => (
        <TeamSections
          key={`${s.id}-${t.teamId}`} team={t} page={page} titled={report.teams.length > 1} canManage={canManage && !!t.teamId} onOpen={onOpen}
          onSave={(body) => change(() => api.planSprintTeam(key, s.id, t.teamId!, body))}
        />
      ))}
      {dialog}
    </div>
  );
}

function TeamSections({ team: t, page, titled, canManage, onOpen, onSave }: {
  team: ReportTeam;
  page: SprintReportPage;
  titled: boolean;
  canManage: boolean;
  onOpen: (ref: string) => void;
  onSave: (body: { capacity?: number | null; notes?: string }) => Promise<void>;
}) {
  const { settings, kept } = page;
  const state = page.report!.sprint.state;
  const sections: Record<string, ReactNode> = {
    highlights: t.highlights.length > 0 && (
      <ul className="sr-points">
        {t.highlights.map((h) => (
          <li key={h.text} className={h.tone}><Icon name={h.tone === 'warn' ? 'warn' : h.tone === 'good' ? 'good' : 'critical'} /> {h.text}</li>
        ))}
      </ul>
    ),
    velocity: <Velocity team={t} window={settings.velocityWindow} />,
    capacity: <Capacity team={t} editable={canManage && !kept} started={state !== 'future'} onSave={onSave} />,
    last: t.last ? (
      <>
        <p className="sr-lead">
          <b>{t.last.name}</b> {lastLine(t.last)}
        </p>
        <Tickets groups={lastGroups(t.last.items)} columns={settings.columns} onOpen={onOpen} empty={`${t.name} had no tickets in ${t.last.name}.`} />
      </>
    ) : <p className="meta">There is no finished sprint before this one yet.</p>,
    plan: (
      <>
        <p className="sr-lead">
          {num(t.plan.points)} points in the sprint{state !== 'future' && <>, <b>{num(t.plan.done)}</b> finished</>}.
        </p>
        <Tickets groups={planGroups(t.plan.items)} columns={settings.columns} outcome={state !== 'future'} onOpen={onOpen} empty="No tickets planned yet." />
      </>
    ),
    people: t.people.length > 0 && <People team={t} />,
    notes: <Notes text={t.notes} editable={canManage} onSave={(notes) => onSave({ notes })} />,
  };
  return (
    <section className="sr-team" aria-label={teamName(t)}>
      {titled && <h2 className="sr-team-name">{teamName(t)}</h2>}
      <div className="sr-grid">
        {settings.sections.map(({ id, on }) => {
          if (!on || !sections[id] || (id === 'notes' && !t.notes && !canManage)) return null;
          return (
            <div key={id} className={`tile sr-${id}${id === 'notes' && !t.notes ? ' sr-screen' : ''}`}>
              <h3>{id === 'last' && t.last?.running ? 'Running sprint' : SECTION_LABELS[id]}</h3>
              {sections[id]}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Planned against finished for the last sprints: a neutral bar for the plan, the brand's for what was done. */
function Velocity({ team, window }: { team: ReportTeam; window: number }) {
  const { sprints, average } = team.velocity;
  if (!sprints.length) return <p className="meta">Velocity appears once a sprint is complete.</p>;
  const max = Math.max(1, ...sprints.flatMap((s) => [s.committed, s.completed]));
  const counted = Math.min(window, sprints.length);
  return (
    <>
      <p className="sr-lead"><b className="sr-big">{num(average)}</b> points a sprint, over the last {counted} sprint{counted === 1 ? '' : 's'}</p>
      <div className="sr-bars" role="list">
        {sprints.map((s) => (
          <div key={s.id} role="listitem" className="sr-bar-group" title={`${s.name}: planned ${num(s.committed)}, finished ${num(s.completed)}`}>
            <div className="sr-bar-pair">
              {([['plan', s.committed], ['done', s.completed]] as const).map(([k, v]) => (
                <div key={k} className="sr-bar-col"><span>{num(v)}</span><i className={k} style={{ height: `${(v / max) * 100}%` }} /></div>
              ))}
            </div>
            <span className="sr-bar-name">{s.name}</span>
          </div>
        ))}
      </div>
      <p className="sr-legend"><i className="plan" /> Planned <i className="done" /> Finished</p>
    </>
  );
}

const SOURCE = { sprint: tr('set for this sprint'), team: tr("the team's usual"), velocity: tr('from its velocity') };

function Capacity({ team, editable, started, onSave }: {
  team: ReportTeam;
  editable: boolean;
  started: boolean;
  onSave: (body: { capacity: number | null }) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async (value: string) => {
    await onSave({ capacity: value.trim() === '' ? null : Number(value) });
    setDraft(null);
  };
  const { points, source } = team.capacity;
  return (
    <div className="sr-scroll">
      <table className="flow-table sr-capacity">
        <thead>
          <tr><th>Description</th><th aria-label="Sign" /><th className="num">Planned</th><th className="num">Actual</th><th className="num">Delta</th><th className="num">% of planned</th></tr>
        </thead>
        <tbody>
          {capacityLines(team).map((l) => (
            <tr key={l.id} className={l.id === 'remaining' ? 'total' : ''}>
              <td>
                {l.label}
                {l.id === 'capacity' && source && <span className="meta"> {SOURCE[source]}</span>}
                {l.hint && <span className={`sr-hint${l.over ? ' over' : ''}`}>{l.over && <Icon name="warn" />} {l.hint}</span>}
              </td>
              <td className="sr-sign">{l.sign}</td>
              <td className={`num${l.id === 'remaining' && (l.planned ?? 0) < 0 ? ' warn' : ''}`}>
                {l.id === 'capacity' && editable ? (
                  draft === null ? (
                    <button className="link sr-edit" title="Change this team's capacity for this sprint" onClick={() => setDraft(points === null ? '' : String(points))}>
                      {points === null ? 'Set' : num(points)} <Icon name="edit" />
                    </button>
                  ) : (
                    <form className="sr-edit-form" onSubmit={(e) => (e.preventDefault(), void save(draft))}>
                      <input type="number" min={0} max={9999} step={0.5} autoFocus aria-label="Capacity in points" value={draft} placeholder="Usual" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setDraft(null)} />
                      <button className="primary">Save</button>
                      {source === 'sprint' && <button type="button" onClick={() => void save('')}>Use the usual</button>}
                    </form>
                  )
                ) : l.id === 'remaining' && l.planned !== null ? signed(l.planned).replace('+', '') : num(l.planned)}
              </td>
              <td className="num">{l.id === 'capacity' ? '' : num(l.actual)}</td>
              <td className="num">{delta(l) === null ? '' : signed(delta(l)!)}</td>
              <td className="num">{percent(l) === null ? '' : `${percent(l)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="meta">{started ? 'Actual counts finished points.' : 'Actual fills in once the sprint starts.'}</p>
    </div>
  );
}

function Tickets({ groups, columns, outcome, onOpen, empty }: {
  groups: { id: string; label: string; items: ReportEntry[] }[];
  columns: ReportColumn[];
  /** Marks the finished ones. */
  outcome?: boolean;
  onOpen: (ref: string) => void;
  empty: string;
}) {
  if (!groups.length) return <p className="meta">{empty}</p>;
  return (
    <div className="sr-scroll">
      <table className="flow-table sr-tickets">
        <thead><tr><th>Ticket</th>{columns.map((c) => <th key={c} className={c === 'points' ? 'num' : ''}>{COLUMN_LABELS[c]}</th>)}</tr></thead>
        {groups.map((g) => (
          <tbody key={g.id}>
            <tr className="sr-group"><th colSpan={columns.length + 1}>{g.label} <span>{g.items.length} · {num(groupPoints(g.items))} pts</span></th></tr>
            {g.items.map((e) => (
              <tr key={e.ref} className={outcome && e.outcome === 'done' ? 'done' : ''}>
                <td>
                  <button className="sr-ticket" onClick={() => onOpen(e.ref)}>
                    <span className={`type-badge ${e.type}`}><Icon name={e.type} /></span>
                    <span className="mono">{e.ref}</span>
                    <span className="sr-title">{e.title}</span>
                  </button>
                  {e.carriedTimes > 1 && <span className="sr-again" title={`Carried over from ${e.carriedTimes} sprints before this one`}>carried {e.carriedTimes}×</span>}
                </td>
                {columns.map((c) => (
                  <td key={c} className={c === 'points' ? 'num' : c === 'assignee' && !e.assignee ? 'meta' : ''}>
                    {c === 'status' ? <><i className={`stage-dot ${e.stage}`} title={OUTCOME_LABELS[e.outcome]} /> {cell(e, c)}</>
                      : c === 'priority' ? <span className="sr-prio"><Priority level={e.priority} /> {cell(e, c)}</span>
                        : c === 'due' ? (e.due ? shortDay(e.due) : '–') : cell(e, c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function People({ team }: { team: ReportTeam }) {
  const max = Math.max(1, ...team.people.map((p) => p.points));
  return (
    <table className="flow-table sr-people">
      <thead><tr><th>Name</th><th className="num">Tickets</th><th>Points finished</th></tr></thead>
      <tbody>
        {team.people.map((p) => (
          <tr key={p.id ?? 'none'}>
            <td>{p.id ? p.name : tr(p.name)}</td>
            <td className="num">{p.items}</td>
            <td>
              <span className="sr-load">
                <span className="sr-load-track" style={{ width: `${(p.points / max) * 60}%` }}><i style={{ width: p.points ? `${(p.done / p.points) * 100}%` : 0 }} /></span>
                {num(p.done)} of {num(p.points)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Notes({ text, editable, onSave }: { text: string; editable: boolean; onSave: (notes: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <>
        {text && <p className="sr-notes-text">{text}</p>}
        {editable && <button className="link sr-screen" onClick={() => setDraft(text)}>{text ? 'Edit notes' : 'Add notes'}</button>}
      </>
    );
  }
  return (
    <form className="sr-notes-form" onSubmit={(e) => (e.preventDefault(), void onSave(draft).then(() => setDraft(null)))}>
      <textarea autoFocus rows={4} maxLength={4000} aria-label="Notes" value={draft} placeholder="Holidays, risks, decisions: what the numbers can't say" onChange={(e) => setDraft(e.target.value)} />
      <div><button className="primary">Save</button> <button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
    </form>
  );
}
