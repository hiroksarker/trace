import { useEffect, useState, type ReactNode } from 'react';
import type { Api, AttentionTest, MilestoneTickets, ReleaseReportData, ReportScope, SavedReport } from '../api';
import { locale, tr } from '../i18n';
import { Icon } from '../icons';
import { STATUS, StatusBar, StatusPill } from '../TestRun';
import { Burndown, DayBars } from './Charts';
import { DefectsTab, Figures, Sections, Testers } from './Insights';
import { percent } from './words';

type Nav = { api: Api; projectKey: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void };
const when = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

const RESULT: Record<MilestoneTickets['list'][number]['result'], { label: string; tone: string }> = {
  failing: { label: tr('Failing'), tone: 'critical' }, no_tests: { label: tr('No tests'), tone: 'major' },
  not_tested: { label: tr('Not all tested'), tone: '' }, passing: { label: tr('Passing'), tone: 'good' },
};

/** The tickets of a milestone, and whether the tests linked to them pass in its runs. */
export function Tickets({ t, onOpen }: { t: MilestoneTickets; onOpen: (ref: string) => void }) {
  if (!t.total) return <p className="meta">No stories or tasks have this milestone yet.</p>;
  return (
    <>
      <p className="meta">{`${t.passing} passing, ${t.failing} failing, ${t.notTested} not all tested, ${t.noTests} without tests`}</p>
      <div className="table-scroll">
        <table className="results ti-defects">
          <thead><tr><th>Ticket</th><th>State</th><th className="num">Tests</th><th>Result</th></tr></thead>
          <tbody>
            {t.list.map((x) => (
              <tr key={x.ref}>
                <td><button className="link" onClick={() => onOpen(x.ref)}><span className="mono">{x.ref}</span> {x.title}</button></td>
                <td>{tr(x.state)}</td>
                <td className="num">{x.cases ? `${x.passed}/${x.cases}` : '0'}</td>
                <td><span className={`ti-sev ${RESULT[x.result].tone}`}>{RESULT[x.result].label}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.total > t.list.length && <p className="meta">{`The first ${t.list.length} of ${t.total}.`}</p>}
    </>
  );
}

function Tests({ title, of }: { title: string; of: { total: number; list: AttentionTest[] } }) {
  if (!of.total) return null;
  return (
    <section>
      <h4>{title} <span className="count">{of.total}</span></h4>
      <table className="results compact ti-tests">
        <tbody>
          {of.list.map((t) => (
            <tr key={`${t.run} ${t.ref}`}>
              <td className="st"><StatusPill status={t.status} custom={t.custom} /></td>
              <td><span className="mono">{t.ref}</span> {t.title}{t.message && <div className="note">{t.message.split('\n')[0]}</div>}</td>
              <td className="meta">{t.assignee ?? t.by ?? tr('Nobody')}<div>{t.run}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
      {of.total > of.list.length && <p className="meta">{`The first ${of.list.length} of ${of.total}.`}</p>}
    </section>
  );
}

/** The page people read, print and keep. */
export function ReportPage({ r, name, note, foot, onOpen, onOpenRun }: Pick<Nav, 'onOpen' | 'onOpenRun'> & { r: ReleaseReportData; name: string; note?: string; foot?: ReactNode }) {
  const c = r.counts;
  const left = r.progress.left;
  const open = r.defects.filter((d) => d.open).length;
  const rest = [
    c.failed && (c.failed === 1 ? tr('1 failed') : tr(`${c.failed} failed`)), c.blocked && (c.blocked === 1 ? tr('1 blocked') : tr(`${c.blocked} blocked`)),
    left && (left === 1 ? tr('1 still to do') : tr(`${left} still to do`)),
    r.defects.length > 0 && (open === 1 ? tr('1 bug open') : tr(`${open} bugs open`)),
  ].filter(Boolean);
  return (
    <article className="tile ti-report ti">
      <header>
        <h3>{name}</h3>
        <p className="meta">{r.project.name}{r.milestone && <> · {`Milestone ${r.milestone.name}`}</>} · {`Numbers of ${when(r.madeAt)}`}{foot}</p>
        {note && <p className="prewrap">{note}</p>}
      </header>
      <section>
        <p className="ti-lead"><b>{`${percent(c.passed, c.total)}% passed`}</b>: {`${c.passed} of ${c.total} tests`}{rest.length > 0 && `, ${rest.join(', ')}`}.</p>
        <StatusBar c={c} wide />
        <div className="ti-legend plain">
          {(['passed', 'blocked', 'retest', 'failed', 'skipped', 'untested'] as const).filter((s) => c[s]).map((s) => (
            <span key={s}><i style={{ background: STATUS[s].color }} />{STATUS[s].label}: {c[s]}</span>
          ))}
          {r.custom.map((s) => <span key={s.name}><i style={{ background: s.color }} />{tr(s.name)}: {s.count}</span>)}
        </div>
        {r.replaced > 0 && <p className="meta">{r.replaced === 1 ? '1 older result is left out: a later rerun of that test took its place.' : `${r.replaced} older results are left out: later reruns of those tests took their place.`}</p>}
      </section>
      <Figures i={r} />
      <div className="ti-two">
        {c.total > 0 && r.progress.points.length > 1 && <section><h4>Tests left</h4><Burndown progress={r.progress} due={r.due} /></section>}
        {r.activity.total > 0 && <section><h4>Results per day</h4><DayBars days={r.activity.days} /></section>}
      </div>
      <Tests title={tr('Failed')} of={r.attention.failed} />
      <Tests title={tr('Blocked')} of={r.attention.blocked} />
      <section><h4>Bugs these tests found</h4><DefectsTab defects={r.defects} onOpen={onOpen} empty={tr('None.')} /></section>
      {r.tickets && <section><h4>Tickets</h4><Tickets t={r.tickets} onOpen={onOpen} /></section>}
      <section>
        <h4>Test runs</h4>
        <table className="results compact ti-sections">
          <tbody>
            {r.runs.map((x) => (
              <tr key={x.ref}>
                <td>
                  <button className="link" onClick={() => onOpenRun(x.ref)}><span className="mono">{x.ref}</span> {x.name}</button>
                  <div className="meta">{x.open ? 'Open' : 'Completed'} · {`${x.passed} of ${x.total} passed`}{x.rerunOf && <> · {`rerun of ${x.rerunOf}`}</>}</div>
                </td>
                <td className="bar-cell"><StatusBar c={x} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="ti-two">
        <section><h4>Folders</h4><Sections rows={r.sections} /></section>
        <section><h4>Testers</h4><Testers t={r.testers} /></section>
      </div>
      <Tests title={tr('Still to do')} of={r.attention.left} />
    </article>
  );
}

function SaveForm({ start, busy, onSave, onCancel }: {
  start: { name: string; note: string; shared: boolean }; busy: boolean; onSave: (v: { name: string; note: string; shared: boolean }) => void; onCancel: () => void;
}) {
  const [v, setV] = useState(start);
  return (
    <form className="tile add-run ti-save" onSubmit={(e) => (e.preventDefault(), onSave({ ...v, name: v.name.trim() }))}>
      <label>Name<input value={v.name} required maxLength={200} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
      <label>Note<textarea value={v.note} rows={3} maxLength={4000} placeholder="What readers should know: the build, what was left out, what you recommend" onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      <fieldset className="run-scope">
        <label><input type="radio" checked={!v.shared} onChange={() => setV({ ...v, shared: false })} /> Only me</label>
        <label><input type="radio" checked={v.shared} onChange={() => setV({ ...v, shared: true })} /> Everyone in this project</label>
      </fieldset>
      <div className="actions">
        <button className="primary" disabled={busy || !v.name.trim()}>Save</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** A report made now, which can be saved, or a saved one, which its owner can change and bring up to date. */
export function ReportView({ scope, saved, title, onSaved, onGone, ...nav }: Nav & {
  scope?: ReportScope; saved?: SavedReport; title: string; onSaved: (r: SavedReport) => void; onGone?: () => void;
}) {
  const { api, projectKey } = nav;
  const [live, setLive] = useState<ReleaseReportData | null>(null);
  const [form, setForm] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = JSON.stringify(scope);
  useEffect(() => {
    setLive(null);
    setError('');
    setForm(false);
    if (saved || !scope) return;
    let here = true;
    api.releaseReport(projectKey, scope).then((r) => here && setLive(r), (e) => here && setError(e.message));
    return () => void (here = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey, asked, saved?.id]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const data = saved?.data ?? live;
  return (
    <div className="ti-report-view">
      <div className="ti-tools">
        <button onClick={() => window.print()} disabled={!data}><Icon name="doc" /> Print or save as PDF</button>
        {!saved && data && <button className="primary" disabled={form} onClick={() => setForm(true)}>Save this report</button>}
        {saved?.mine && (
          <>
            <button disabled={busy} title="Takes today's numbers. The name and the note stay." onClick={() => act(async () => onSaved(await api.refreshReport(projectKey, saved.id)))}><Icon name="refresh" /> Update the numbers</button>
            <button disabled={form} onClick={() => setForm(true)}><Icon name="edit" /> Edit</button>
            {sure ? (
              <button className="danger-link" disabled={busy} onClick={() => act(async () => (await api.deleteReport(projectKey, saved.id), onGone?.()))}>Delete it for good</button>
            ) : (
              <button className="danger-link" onClick={() => setSure(true)}><Icon name="trash" /> Delete</button>
            )}
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {form && (
        <SaveForm
          busy={busy} onCancel={() => setForm(false)}
          start={saved ? { name: saved.name, note: saved.note, shared: saved.shared } : { name: title, note: '', shared: false }}
          onSave={(v) => act(async () => {
            onSaved(saved ? await api.updateReport(projectKey, saved.id, v) : await api.saveReport(projectKey, { ...scope!, ...v }));
            setForm(false);
          })}
        />
      )}
      {!data && !error && <p className="meta">Loading…</p>}
      {data && (
        <ReportPage
          r={data} name={saved?.name ?? title} note={saved?.note} onOpen={nav.onOpen} onOpenRun={nav.onOpenRun}
          foot={saved && <> · {saved.shared ? `Shared by ${saved.owner}` : tr('Only you see this')}</>}
        />
      )}
    </div>
  );
}
