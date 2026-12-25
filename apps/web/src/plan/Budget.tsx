import { locale, tr } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, PlanCost, Project, ProjectBudget } from '../api';
import { Icon } from '../icons';
import { date, Dialog, plural } from './shared';

const CATEGORIES: [string, string][] = [['people', tr('People')], ['software', tr('Software')], ['suppliers', tr('Suppliers')], ['equipment', tr('Equipment')], ['other', tr('Other')]];
const VERDICT: Record<ProjectBudget['value']['verdict'], [string, string]> = {
  no_budget: ['', tr('No budget yet')], not_started: ['', tr('Nothing spent or finished yet')], on_track: ['good', tr('On track')], watch: ['warn', tr('Watch this')], over: ['bad', tr('Heading over budget')],
};

/** What the project should cost, what it has cost and what it will (earned value). Only for people who manage the plan. */
export function Budget({ api, project }: { api: Api; project: Project }) {
  const key = project.key;
  const [b, setB] = useState<ProjectBudget | null>(null);
  const [settings, setSettings] = useState(false);
  const [adding, setAdding] = useState<'planned' | 'actual' | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.budget(key).then(setB, (e) => setError((e as Error).message)), [api, key]);
  useEffect(() => void load(), [load, project]);
  if (!b) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;

  const money = (n: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: b.settings.currency, maximumFractionDigits: 0 }).format(n);
  const v = b.value;
  const [tone, verdict] = VERDICT[v.verdict];
  const widest = Math.max(v.budget, v.actual, v.forecast ?? 0) || 1;
  const bars: [string, number | null, string, string][] = [
    [tr('Planned by today'), v.planned, 'planned', tr('The part of the budget that should be done by now')],
    [tr('Earned'), v.earned, 'earned', tr('The budget of the work that is done')],
    [tr('Spent'), v.actual, 'spent', tr('Costs recorded, plus logged hours at your rate')],
    [tr('Forecast at the end'), v.forecast, 'forecast', tr('What the whole project costs if it goes on like this')],
  ];
  const remove = (c: PlanCost) => {
    setError('');
    api.removeCost(key, c.id).then(setB, (e) => setError((e as Error).message));
  };

  return (
    <div className="tm-page plan budget">
      <div className="plan-head">
        <p className="meta">What the project should cost, what it has cost and where it is heading. Only people who manage the project plan see this page.</p>
        <div className="plan-actions"><button onClick={() => setSettings(true)}><Icon name="gear" /> Dates and rate</button></div>
      </div>
      {error && <p className="error">{error}</p>}
      <section className="tile">
        <h3 className="budget-verdict"><span className={tone}>{verdict}</span></h3>
        {v.reasons.length > 0 && <ul className="budget-why">{v.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
        <div className="qa-numbers">
          <div><b>{money(v.budget)}</b><span>budget</span><span className="meta">{money(b.planned)} planned{b.changes ? `, ${b.changes > 0 ? '+' : ''}${money(b.changes)} approved changes` : ''}</span></div>
          <div><b>{money(v.actual)}</b><span>spent</span><span className="meta">{money(b.recorded)} recorded, {money(b.people)} for {b.hours} hours</span></div>
          <div><b>{Math.round(b.progress.complete * 100)}%</b><span>of the work done</span><span className="meta">{b.progress.by === 'points' ? `${b.progress.pointsDone} of ${b.progress.points} points` : `${b.progress.done} of ${plural(b.progress.total, 'item')}`}</span></div>
          <div className={v.variance !== null && v.variance < 0 ? 'bad' : ''}><b>{v.forecast === null ? 'Not yet' : money(v.forecast)}</b><span>forecast</span><span className="meta">{v.variance === null ? 'needs spending and finished work' : v.variance < 0 ? `${money(-v.variance)} over` : `${money(v.variance)} under`}</span></div>
          {b.settings.contingency > 0 && <div><b>{money(b.settings.contingency)}</b><span>set aside</span><span className="meta">for risks, not in the budget</span></div>}
        </div>
      </section>
      {v.budget > 0 && (
        <section className="tile">
          <h3>Against the budget</h3>
          <div className="budget-bars">
            {bars.map(([label, amount, id, help]) => (
              <div key={id} title={help}>
                <span>{label}</span>
                <div className="budget-track">
                  {amount !== null && <i className={id} style={{ width: `${(amount / widest) * 100}%` }} />}
                  <em style={{ left: `${(v.budget / widest) * 100}%` }} aria-hidden="true" />
                </div>
                <b>{amount === null ? <span className="meta">{id === 'planned' ? 'Set the dates' : 'Not yet'}</span> : money(amount)}</b>
              </div>
            ))}
          </div>
          <p className="meta">The line marks the budget.{v.costIndex !== null && ` Cost index ${v.costIndex.toFixed(2)}.`}{v.scheduleIndex !== null && ` Schedule index ${v.scheduleIndex.toFixed(2)}.`} Under 1.00 means more cost, or less done, than planned.</p>
        </section>
      )}
      <div className="budget-costs">
        {(['planned', 'actual'] as const).map((kind) => {
          const list = b.costs.filter((c) => c.kind === kind);
          return (
            <section key={kind} className="tile">
              <h3>{kind === 'planned' ? 'Planned costs' : 'Recorded costs'}<span className="spacer" /><button onClick={() => setAdding(kind)}><Icon name="plus" /> Add</button></h3>
              {!list.length ? <p className="meta">{kind === 'planned' ? 'What do you expect to pay for? These add up to the budget.' : 'Bills and purchases. Hours logged on tickets are counted already, so leave those out.'}</p> : (
                <table className="results">
                  <tbody>
                    {list.map((c) => (
                      <tr key={c.id}>
                        <td>{c.title}<span className="meta">{CATEGORIES.find(([id]) => id === c.category)?.[1]}{c.spent_on ? `, ${date(c.spent_on)}` : ''}</span></td>
                        <td className="right">{money(c.amount)}</td>
                        <td className="right"><button className="link" aria-label={`Remove ${c.title}`} onClick={() => remove(c)}><Icon name="trash" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {kind === 'actual' && !b.settings.hourlyRate && b.hours > 0 && <p className="warn-box">{b.hours} hours are logged on tickets. Set an hourly rate to count them.</p>}
            </section>
          );
        })}
      </div>
      {adding && <CostDialog kind={adding} currency={b.settings.currency} onClose={() => setAdding(null)} onSave={async (body) => (setB(await api.addCost(key, { kind: adding, ...body })), setAdding(null))} />}
      {settings && <SettingsDialog budget={b} onClose={() => setSettings(false)} onSave={async (body) => (setB(await api.setBudget(key, body)), setSettings(false))} />}
    </div>
  );
}

function CostDialog({ kind, currency, onClose, onSave }: {
  kind: 'planned' | 'actual';
  currency: string;
  onClose: () => void;
  onSave: (c: { category: string; title: string; amount: number; spentOn?: string }) => Promise<unknown>;
}) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('people');
  const [spentOn, setSpentOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = () => {
    setBusy(true);
    onSave({ category, title, amount: Number(amount), ...(spentOn ? { spentOn } : {}) }).catch((e) => (setError((e as Error).message), setBusy(false)));
  };
  return (
    <Dialog title={kind === 'planned' ? 'Add a planned cost' : 'Record a cost'} onClose={onClose} onSubmit={save}>
      <label>What for<input autoFocus required maxLength={200} value={title} placeholder="Card terminal for testing" onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="row">
        <label>Amount in {currency}<input required type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>Kind<select value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {kind === 'actual' && <label>Paid on<input type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} /></label>}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions"><span className="spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>Add</button></div>
    </Dialog>
  );
}

function SettingsDialog({ budget, onClose, onSave }: { budget: ProjectBudget; onClose: () => void; onSave: (s: Partial<ProjectBudget['settings']>) => Promise<unknown> }) {
  const s = budget.settings;
  const [currency, setCurrency] = useState(s.currency);
  const [rate, setRate] = useState(String(s.hourlyRate || ''));
  const [contingency, setContingency] = useState(String(s.contingency || ''));
  const [startsOn, setStartsOn] = useState(s.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(s.endsOn ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = () => {
    setBusy(true);
    onSave({ currency, hourlyRate: Number(rate), contingency: Number(contingency), startsOn: startsOn || null, endsOn: endsOn || null })
      .catch((e) => (setError((e as Error).message), setBusy(false)));
  };
  return (
    <Dialog title="Dates and rate" onClose={onClose} onSubmit={save}>
      <div className="row">
        <label>Project starts<input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></label>
        <label>Project ends<input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></label>
      </div>
      <div className="row">
        <label>Currency<input required pattern="[A-Z]{3}" title="Three letters, such as USD or BDT" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
        <label>Cost of one hour<input type="number" min="0" step="0.01" value={rate} placeholder="0" onChange={(e) => setRate(e.target.value)} /></label>
        <label>Set aside for risks<input type="number" min="0" step="0.01" value={contingency} placeholder="0" onChange={(e) => setContingency(e.target.value)} /></label>
      </div>
      <p className="meta">The hourly rate turns time logged on tickets into money: {budget.hours} hours logged, {budget.estimatedHours} estimated.</p>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions"><span className="spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>Save</button></div>
    </Dialog>
  );
}
