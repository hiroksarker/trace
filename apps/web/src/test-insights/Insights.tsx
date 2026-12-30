import { Fragment, useState, type ReactNode } from 'react';
import type { ActivityDay, Insight, RecentResult, ResultStatus, StatusCounts, TestDefect } from '../api';
import { locale, tr } from '../i18n';
import { STATUS, StatusBar, StatusPill } from '../TestRun';
import { Burndown, DayBars } from './Charts';
import { forecast, percent, shortDay, span } from './words';

export const SEVERITY: Record<string, string> = { critical: tr('Critical'), major: tr('Major'), minor: tr('Minor') };

export function Figure({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'good' | 'bad' | 'plain' }) {
  return (
    <div className={`ti-figure ${tone ?? ''}`}>
      <span className="meta">{label}</span>
      <b>{value}</b>
      {note ? <span className="note">{note}</span> : null}
    </div>
  );
}

/** The numbers above a chart or a report: how far, how fast, when. */
export function Figures({ i }: { i: Pick<Insight, 'progress' | 'due' | 'counts'> }) {
  const f = forecast(i);
  const p = i.progress;
  return (
    <div className="ti-figures">
      <Figure label="Done" value={`${percent(p.done, i.counts.total)}%`} note={`${p.done} of ${i.counts.total} tests`} />
      <Figure label="Expected end" value={f.title} note={f.why} tone={f.tone} />
      {p.left > 0 && (
        <Figure
          label="Work left" value={p.effort.known ? span(p.effort.ms) : tr('Unknown')}
          note={
            p.effort.known === 0 ? tr('None of these tests has been timed yet')
              : p.effort.known < p.effort.of ? tr(`From the ${p.effort.known} of ${p.effort.of} tests with a known time`)
                : tr('From how long these tests took before')
          }
        />
      )}
      <Figure label="Due" value={i.due ? shortDay(i.due) : tr('No date')} note={i.due ? undefined : tr('Set one on the milestone')} />
    </div>
  );
}

export function ProgressTab({ i }: { i: Insight }) {
  const p = i.progress;
  return (
    <div className="ti">
      <Figures i={i} />
      {p.points.length > 1 && i.counts.total > 0 && (
        <section>
          <h4>Tests left</h4>
          <Burndown progress={p} due={i.due} />
        </section>
      )}
      <div className="ti-two">
        <section>
          <h4>Testers</h4>
          <Testers t={i.testers} />
        </section>
        <section>
          <h4>Folders</h4>
          <Sections rows={i.sections} />
        </section>
      </div>
    </div>
  );
}

export function Testers({ t }: { t: Insight['testers'] }) {
  if (!t.people.length) return <p className="meta">Nobody has a test or a result yet.</p>;
  return (
    <table className="results compact">
      <thead><tr><th>Person</th><th className="num">Results</th><th className="num">Failed</th><th className="num">Assigned</th><th className="num">Left</th></tr></thead>
      <tbody>
        {t.people.map((p) => (
          <tr key={p.name}><td>{p.name}</td><td className="num">{p.results}</td><td className="num">{p.failed}</td><td className="num">{p.assigned}</td><td className="num">{p.left}</td></tr>
        ))}
        {t.unassigned > 0 && <tr className="quiet"><td>Nobody</td><td /><td /><td /><td className="num">{t.unassigned}</td></tr>}
      </tbody>
    </table>
  );
}

export function Sections({ rows }: { rows: ({ section: string } & StatusCounts)[] }) {
  return (
    <table className="results compact ti-sections">
      <tbody>
        {rows.map((s) => (
          <tr key={s.section}>
            <td>{s.section || tr('(No feature)')}<div className="meta">{`${s.total - s.untested - s.retest} of ${s.total} done`}{s.failed > 0 && <> · {`${s.failed} failed`}</>}</div></td>
            <td className="bar-cell"><StatusBar c={s} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const PAGE = 40;
const dayOf = (at: string) => new Date(at).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });

export function ActivityTab({ i, showRun, onPick }: { i: Insight; showRun?: boolean; onPick: (r: RecentResult) => void }) {
  const [status, setStatus] = useState<ResultStatus | ''>('');
  const [by, setBy] = useState('');
  const [many, setMany] = useState(PAGE);
  const { recent, total, days } = i.activity;
  if (!total) return <p className="meta ti">No results yet.</p>;
  const people = [...new Set(recent.map((r) => r.by))].sort();
  const rows = recent.filter((r) => (!status || r.status === status) && (!by || r.by === by));
  return (
    <div className="ti">
      <section>
        <h4>Results per day</h4>
        <DayBars days={days as ActivityDay[]} />
      </section>
      <section>
        <div className="ti-head">
          <h4>Latest results</h4>
          <span className="spacer" />
          <select value={status} aria-label="Result" onChange={(e) => (setStatus(e.target.value as ResultStatus | ''), setMany(PAGE))}>
            <option value="">All results</option>
            {(['passed', 'failed', 'blocked', 'retest'] as const).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </select>
          <select value={by} aria-label="Tester" onChange={(e) => (setBy(e.target.value), setMany(PAGE))}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <ul className="ti-feed">
          {rows.slice(0, many).map((r, n) => (
            <Fragment key={n}>
              {(!n || dayOf(rows[n - 1].at) !== dayOf(r.at)) && <li className="day">{dayOf(r.at)}</li>}
              <li>
                <StatusPill status={r.status} custom={r.custom} />
                <div>
                  <button className="link" onClick={() => onPick(r)}><span className="mono">{r.caseRef}</span> {r.title}</button>
                  {r.row && <span className="meta"> · {r.row}</span>}
                  {r.message && <div className="note">{r.message.split('\n')[0]}</div>}
                  <div className="meta">{r.by}{showRun && <> · {r.run}</>}</div>
                </div>
                <time className="meta" dateTime={r.at}>{new Date(r.at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</time>
              </li>
            </Fragment>
          ))}
        </ul>
        {!rows.length && <p className="meta">No results match.</p>}
        {rows.length > many && <button className="show-more" onClick={() => setMany(many + PAGE)}>Show more</button>}
        {rows.length <= many && total > recent.length && <p className="meta">{`The latest ${recent.length} of ${total} results.`}</p>}
      </section>
    </div>
  );
}

export function DefectsTab({ defects, showRun, onOpen, onOpenRun, empty }: {
  defects: TestDefect[]; showRun?: boolean; onOpen: (ref: string) => void; onOpenRun?: (ref: string) => void; empty: string;
}) {
  const open = defects.filter((d) => d.open).length;
  if (!defects.length) return <p className="meta ti">{empty}</p>;
  return (
    <div className="ti">
      <p className="meta">{`${open} open, ${defects.length - open} closed`}</p>
      <div className="table-scroll">
        <table className="results ti-defects">
          <thead><tr><th>Bug</th><th>Severity</th><th>State</th><th>Assignee</th><th>Found by</th></tr></thead>
          <tbody>
            {defects.map((d) => (
              <tr key={d.ref} className={d.open ? '' : 'closed'}>
                <td><button className="link" onClick={() => onOpen(d.ref)}><span className="mono">{d.ref}</span> {d.title}</button></td>
                <td>{d.severity ? <span className={`ti-sev ${d.severity}`}>{SEVERITY[d.severity] ?? d.severity}</span> : <span className="meta">Not set</span>}</td>
                <td>{tr(d.state)}</td>
                <td>{d.assignee ?? <span className="meta">Nobody</span>}</td>
                <td>
                  <span className="mono">{d.caseRef}</span> {d.caseTitle}
                  {showRun && <div className="meta">{onOpenRun ? <button className="link" onClick={() => onOpenRun(d.run)}>{d.run}</button> : d.run} {d.runName}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Tabs that look the same on a run and a milestone. */
export function Tabs<T extends string>({ tabs, tab, onTab, label }: { tabs: { id: T; label: string; count?: number }[]; tab: T; onTab: (t: T) => void; label: string }) {
  return (
    <div className="ti-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => onTab(t.id)}>
          {t.label}{t.count ? <span className="count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
