import { tr } from '../i18n';
import type { SharedSteps } from '../api';
import { Icon } from '../icons';
import { blankStep, moved, numbers, type DraftStep } from './repeat';
import './repeat.css';

/** The table where steps are written: action, test data and expected result, with shared sets as single rows. */
export function StepsEditor({ steps, sets, onChange, everyExpected = false, canShare = true }: {
  steps: DraftStep[];
  sets: SharedSteps[];
  onChange: (steps: DraftStep[]) => void;
  /** Marks steps that still need an expected result. */
  everyExpected?: boolean;
  /** Whether shared sets can be used here; a shared set can't hold another. */
  canShare?: boolean;
}) {
  const at = numbers(steps, sets);
  const edit = (i: number, patch: Partial<DraftStep>) => onChange(steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const remove = (i: number) => onChange(steps.length > 1 ? steps.filter((_, j) => j !== i) : [blankStep()]);
  /** A set takes the place of a last row nobody has written in. */
  const use = (set: SharedSteps) => {
    const last = steps.at(-1);
    const kept = last && !last.shared && !last.action.trim() && !last.expected.trim() && !last.data.trim() ? steps.slice(0, -1) : steps;
    onChange([...kept, { action: set.title, expected: '', data: '', shared: set.id }]);
  };
  const own = (i: number, set: SharedSteps) =>
    onChange(steps.flatMap((s, j) => (j === i ? set.steps.map((x) => ({ action: x.action, expected: x.expected ?? '', data: x.data ?? '' })) : [s])));
  return (
    <>
      <table className="steps-edit">
        <thead>
          <tr><th>#</th><th>Step</th><th>Test data</th><th>Expected result</th><th /></tr>
        </thead>
        <tbody>
          {steps.map((s, i) => {
            const set = s.shared ? sets.find((x) => x.id === s.shared) : undefined;
            const name = s.shared ? (set?.title ?? tr('Shared steps')) : tr(`step ${at[i]}`);
            return (
              <tr key={i} className={s.shared ? 'shared-row' : ''}>
                <td className="num">{at[i]}</td>
                {s.shared ? (
                  <td colSpan={3}>
                    <div className="shared-use">
                      <div className="shared-use-head">
                        <Icon name="link" /> <b>{name}</b> <span className="meta">Shared steps{set ? ` · ${set.steps.length} step${set.steps.length === 1 ? '' : 's'}` : ''}</span>
                        <span className="spacer" />
                        {set && (
                          <button type="button" className="link" title="Copy these steps into this case, so they can be changed here only" onClick={() => own(i, set)}>
                            Make them this case's own
                          </button>
                        )}
                      </div>
                      {set && <ol start={at[i]}>{set.steps.map((x, n) => <li key={n}>{x.action}{x.expected && <span className="meta"> → {x.expected}</span>}</li>)}</ol>}
                    </div>
                  </td>
                ) : (
                  <>
                    <td><textarea rows={2} value={s.action} aria-label={`Step ${at[i]}`} onChange={(e) => edit(i, { action: e.target.value })} /></td>
                    <td><textarea rows={2} value={s.data} aria-label={`Test data ${at[i]}`} onChange={(e) => edit(i, { data: e.target.value })} /></td>
                    <td>
                      <textarea
                        rows={2} value={s.expected} aria-label={`Expected ${at[i]}`}
                        className={everyExpected && s.action.trim() && !s.expected.trim() ? 'needs' : ''}
                        onChange={(e) => edit(i, { expected: e.target.value })}
                      />
                    </td>
                  </>
                )}
                <td className="step-tools">
                  {steps.length > 1 && (
                    <>
                      <button type="button" className="icon-btn" aria-label={`Move ${name} up`} title="Move up" disabled={i === 0} onClick={() => onChange(moved(steps, i, i - 1))}><Icon name="up" /></button>
                      <button type="button" className="icon-btn" aria-label={`Move ${name} down`} title="Move down" disabled={i === steps.length - 1} onClick={() => onChange(moved(steps, i, i + 1))}><Icon name="down" /></button>
                    </>
                  )}
                  {(steps.length > 1 || s.shared) && (
                    <button type="button" className="icon-btn" aria-label={`Remove ${name}`} title="Remove" onClick={() => remove(i)}><Icon name="close" /></button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="steps-add">
        <button type="button" className="link" onClick={() => onChange([...steps, blankStep()])}>+ Add step</button>
        {canShare && sets.length > 0 && (
          <select value="" aria-label="Use shared steps" onChange={(e) => { const set = sets.find((x) => x.id === e.target.value); if (set) use(set); }}>
            <option value="">+ Use shared steps…</option>
            {sets.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.steps.length})</option>)}
          </select>
        )}
      </div>
    </>
  );
}
