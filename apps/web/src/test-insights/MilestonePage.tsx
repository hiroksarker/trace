import { useEffect, useState } from 'react';
import type { Api, MilestoneInsight, RunRow, SavedReport } from '../api';
import { tr } from '../i18n';
import { RunTable } from '../TestManagement';
import { StatusBar } from '../TestRun';
import { ActivityTab, DefectsTab, Figures, ProgressTab, Tabs } from './Insights';
import { ReportView, Tickets } from './ReleaseReport';
import { shortDay } from './words';

type Tab = 'runs' | 'tickets' | 'activity' | 'progress' | 'defects' | 'report';

/** One milestone: its runs together, seen the way a single run is, with its tickets and its report. */
export function MilestonePage({ api, projectKey, id, onOpen, onOpenRun, onBack }: {
  api: Api; projectKey: string; id: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void; onBack: () => void;
}) {
  const [i, setI] = useState<MilestoneInsight | null>(null);
  const [tab, setTab] = useState<Tab>('runs');
  const [saved, setSaved] = useState<SavedReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let here = true;
    api.milestoneInsight(projectKey, id).then((x) => here && setI(x), (e) => here && setError(e.message));
    return () => void (here = false);
  }, [api, projectKey, id]);
  const back = <button className="link ti-back" onClick={onBack}>← All milestones</button>;
  if (!i) return <div>{back}{error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>}</div>;
  const m = i.milestone;
  return (
    <div>
      {back}
      <section className={tab === 'report' ? 'ti-ms report' : 'tile ti-ms'}>
        <div className="tm-ms-head">
          <div>
            <h3>{m.name}</h3>
            <div className="meta">{m.due ? `Due ${shortDay(m.due)}` : 'No due date'}{m.status === 'released' && <> · released</>} · {`${i.counts.total - i.counts.untested} of ${i.counts.total} tested`}</div>
          </div>
          <StatusBar c={i.counts} wide />
        </div>
        <Tabs<Tab>
          label="Views of this milestone" tab={tab} onTab={setTab}
          tabs={[
            { id: 'runs', label: tr('Test runs'), count: i.runs.length }, { id: 'tickets', label: tr('Tickets'), count: i.tickets.total },
            { id: 'activity', label: tr('Activity') }, { id: 'progress', label: tr('Progress') },
            { id: 'defects', label: tr('Defects'), count: i.defects.length },
            ...(i.runs.length ? [{ id: 'report' as const, label: tr('Release report') }] : []),
          ]}
        />
        {tab === 'runs' && (
          <div className="ti">
            {i.runs.length > 0 && <Figures i={i} />}
            <RunTable
              runs={i.runs.map((r) => ({ ...r, milestone: null }) as RunRow)} onOpenRun={onOpenRun}
              empty="No runs for this milestone yet. Pick it when you add a test run."
            />
          </div>
        )}
        {tab === 'tickets' && <Tickets t={i.tickets} onOpen={onOpen} />}
        {tab === 'activity' && <ActivityTab i={i} showRun onPick={(r) => onOpenRun(r.run)} />}
        {tab === 'progress' && <ProgressTab i={i} />}
        {tab === 'defects' && <DefectsTab defects={i.defects} showRun onOpen={onOpen} onOpenRun={onOpenRun} empty={tr('No bugs filed from these runs.')} />}
        {tab === 'report' && (
          <ReportView
            api={api} projectKey={projectKey} onOpen={onOpen} onOpenRun={onOpenRun} title={tr(`Release ${m.name}`)}
            scope={{ milestone: m.id }} saved={saved ?? undefined} onSaved={setSaved} onGone={() => setSaved(null)}
          />
        )}
      </section>
    </div>
  );
}
