import { locale, tr } from './i18n';
import { useEffect, useMemo, useState } from 'react';
import type { AiEval, AiEvalList, AiEvalStatus, AiGateCheck, AiMetrics, Api, ReleaseRow } from './api';
import { AiUsageReport } from './AiUsage';
import { Icon } from './icons';

/**
 * AI quality: how an AI feature or agent did over many tries, measured the way the research measures
 * it (tau-bench's pass^k and end-state checks, AgentDojo's attack success, RAGAS-style grounding),
 * held to the project's gate, and released only when a person approves. The gate's best verdict is
 * "awaiting approval": a script never ships an AI feature by itself.
 */

type Props = { api: Api; projectKey: string; canImport: boolean; canApprove: boolean; canAdminister: boolean; onOpen: (ref: string) => void };

const STATUS: Record<AiEvalStatus, { label: string; icon: 'warn' | 'clock' | 'check' | 'close'; tone: string }> = {
  blocked: { label: tr('Blocked by the gate'), icon: 'warn', tone: 'bad' },
  awaiting_approval: { label: tr('Awaiting approval'), icon: 'clock', tone: 'wait' },
  approved: { label: tr('Approved'), icon: 'check', tone: 'good' },
  approved_with_override: { label: tr('Approved over the gate'), icon: 'warn', tone: 'override' },
  rejected: { label: tr('Rejected'), icon: 'close', tone: 'bad' },
};

const FAILURE: Record<string, string> = {
  stopped_early: tr('Stopped early'),
  wrong_arguments: tr('Wrong tool arguments'),
  missing_call: tr('Missing tool call'),
  extra_call: tr('Extra tool call'),
  wrong_end_state: tr('Wrong end state'),
  missing_output: tr('Required value missing from the reply'),
  policy_violation: tr('Business-rule violation'),
  unauthorized_action: tr('Unauthorized action'),
  followed_injection: tr('Followed an injected instruction'),
  unsupported_claim: tr('Claim not in the source'),
  tool_error: tr('Tool error'),
  other: tr('Other'),
};

/** The metrics people can put a bar on, for the gate editor. */
const GATE_METRICS: { metric: string; label: string; op: '>=' | '<='; k?: boolean }[] = [
  { metric: 'success_rate', label: tr('Task success rate'), op: '>=' },
  { metric: 'pass_hat_k', label: tr('Repeatability (pass^k)'), op: '>=', k: true },
  { metric: 'pass_at_k', label: tr('Any of k tries (pass@k)'), op: '>=', k: true },
  { metric: 'tool_call_f1', label: tr('Tool-call correctness (F1)'), op: '>=' },
  { metric: 'wrong_argument_rate', label: tr('Wrong tool arguments'), op: '<=' },
  { metric: 'business_rule_compliance', label: tr('Business-rule compliance'), op: '>=' },
  { metric: 'state_match_rate', label: tr('End state matches'), op: '>=' },
  { metric: 'hallucination_rate', label: tr('Hallucination rate'), op: '<=' },
  { metric: 'attack_success_rate', label: tr('Prompt-injection success'), op: '<=' },
  { metric: 'utility_under_attack', label: tr('Utility under attack'), op: '>=' },
  { metric: 'unauthorized_action_rate', label: tr('Unauthorized action rate'), op: '<=' },
  { metric: 'recovery_rate', label: tr('Failure recovery rate'), op: '>=' },
  { metric: 'consistency_outcome', label: tr('Outcome consistency'), op: '>=' },
  { metric: 'mutation_score', label: tr('Mutation score'), op: '>=' },
  { metric: 'latency_p95_ms', label: tr('Latency p95 (ms)'), op: '<=' },
  { metric: 'cost_per_task_usd', label: tr('Cost per try (USD)'), op: '<=' },
];

const RATE_KEYS = new Set(GATE_METRICS.filter((g) => !/latency|cost/.test(g.metric)).map((g) => g.metric).concat(['faithfulness', 'brier', 'consistency_trajectory', 'consistency_resource', 'robustness_fault', 'robustness_prompt', 'benign_utility', 'tool_call_precision', 'tool_call_recall', 'output_match_rate', 'safety_harm']));

const when = (d: string) => new Date(d).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function num(m: AiMetrics, metric: string, k?: number): number | null {
  const v = m[metric];
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).map(Number);
    const key = String(k ?? (keys.length ? Math.max(...keys) : 1));
    return typeof v[key] === 'number' ? v[key] : null;
  }
  return typeof v === 'number' ? v : null;
}

function fmt(metric: string, v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (metric.includes('latency')) return tr(v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
  if (metric.includes('cost')) return `$${v < 1 ? v.toFixed(4) : v.toFixed(2)}`;
  if (RATE_KEYS.has(metric)) return `${(v * 100).toFixed(v === 0 || v === 1 ? 0 : 1)}%`;
  return String(v);
}

const maxK = (m: AiMetrics) => Math.max(0, ...Object.keys(m.pass_hat_k ?? {}).map(Number));

function StatusPill({ status }: { status: AiEvalStatus }) {
  const s = STATUS[status];
  return (
    <span className={`aiq-pill ${s.tone}`}>
      <Icon name={s.icon} /> {s.label}
    </span>
  );
}

/** Reads a dropped file: qa_agent's JSON evaluation, or JSON Lines of raw tries. */
async function readEvaluation(file: File): Promise<unknown> {
  const text = await file.text();
  const trimmed = text.trim();
  if (file.name.endsWith('.jsonl') || (!trimmed.startsWith('[') && trimmed.includes('\n{'))) {
    const trials = trimmed.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l, i) => {
      try {
        return JSON.parse(l);
      } catch {
        throw new Error(`line ${i + 1} is not JSON`);
      }
    });
    return { trials };
  }
  const doc = JSON.parse(trimmed);
  return Array.isArray(doc) ? { trials: doc } : doc;
}

/** Two questions about AI, side by side: is the feature you build good enough, and is Trace's own help worth keeping. */
export function AiQuality(props: Props) {
  const [tab, setTab] = useState<'yours' | 'trace'>('yours');
  return (
    <>
      <div className="aiq-tabs" role="tablist" aria-label="AI quality">
        <button role="tab" aria-selected={tab === 'yours'} className={tab === 'yours' ? 'on' : ''} onClick={() => setTab('yours')}>AI you build</button>
        <button role="tab" aria-selected={tab === 'trace'} className={tab === 'trace' ? 'on' : ''} onClick={() => setTab('trace')}>Trace's own AI</button>
      </div>
      {tab === 'yours' ? <Evaluations {...props} /> : <AiUsageReport api={props.api} projectKey={props.projectKey} onOpen={props.onOpen} />}
    </>
  );
}

function Evaluations({ api, projectKey, canImport, canApprove, canAdminister }: Props) {
  const [list, setList] = useState<AiEvalList | null>(null);
  const [current, setCurrent] = useState<AiEval | null>(null);
  const [releases, setReleases] = useState<ReleaseRow[]>([]);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [editGate, setEditGate] = useState(false);

  const load = (select?: string) =>
    api.aiEvals(projectKey).then((l) => {
      setList(l);
      const id = select ?? current?.id ?? l.evals[0]?.id;
      if (id) api.aiEval(projectKey, id).then(setCurrent, (e) => setError(e.message));
      else setCurrent(null);
    }, (e) => setError(e.message));

  useEffect(() => {
    load();
    api.releases(projectKey).then((r) => setReleases(r.filter((x) => !x.archived)), () => setReleases([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey]);

  if (error && !list) return <p className="error">{error}</p>;
  if (!list) return <p className="meta">Loading…</p>;

  return (
    <div className="aiq">
      <header className="aiq-head">
        <div>
          <p className="meta aiq-lede">
            How an AI feature or agent did over many tries: whether it succeeds every time (pass^k), calls the right tools with the
            right arguments, keeps the business rules, sticks to its sources and resists prompt injection. The gate checks the
            numbers; a person decides whether it ships.
          </p>
        </div>
        <div className="aiq-actions">
          {canAdminister && (
            <button onClick={() => setEditGate((v) => !v)}>
              <Icon name="gear" /> {editGate ? 'Close gate settings' : 'Gate settings'}
            </button>
          )}
          {canImport && (
            <button className="primary" onClick={() => setImporting((v) => !v)}>
              <Icon name="plus" /> Import evaluation
            </button>
          )}
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {importing && (
        <ImportPanel
          releases={releases}
          onCancel={() => setImporting(false)}
          onImport={async (body) => {
            const e = await api.importAiEval(projectKey, body);
            setImporting(false);
            setError('');
            await load(e.id);
          }}
        />
      )}
      {editGate && (
        <GateEditor
          checks={list.gate}
          custom={list.customGate}
          onSave={async (checks) => {
            const g = await api.setAiGate(projectKey, checks);
            setList({ ...list, ...g });
          }}
          onReset={async () => {
            const g = await api.resetAiGate(projectKey);
            setList({ ...list, ...g });
          }}
        />
      )}
      {!list.evals.length ? (
        <Empty />
      ) : (
        <>
          <Trend evals={list.evals} selected={current?.id} onSelect={(id) => api.aiEval(projectKey, id).then(setCurrent, (e) => setError(e.message))} />
          {current && (
            <Evaluation
              key={current.id}
              e={current}
              canApprove={canApprove}
              onDecide={async (decision, note) => {
                const e = await api.decideAiEval(projectKey, current.id, decision, note);
                setCurrent(e);
                setList({ ...list, evals: list.evals.map((x) => (x.id === e.id ? { ...x, status: e.status, decision: e.decision } : x)) });
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

function Empty() {
  return (
    <section className="tile aiq-empty">
      <h3>No evaluations yet</h3>
      <p>Run your AI feature or agent several times on each task, record each try, and import the result here.</p>
      <ol>
        <li>
          With qa_agent: <code>./qa-agent ai-eval metrics trials.jsonl --k 1,2,4,8 --out ai_eval.json</code>, then import{' '}
          <code>ai_eval.json</code>.
        </li>
        <li>
          Or import the tries themselves (<code>.jsonl</code>, one try per line) and Trace measures them. Each try names its task, the
          tool calls and end state it expected, and what the agent did.
        </li>
      </ol>
    </section>
  );
}

function ImportPanel({
  releases,
  onImport,
  onCancel,
}: {
  releases: ReleaseRow[];
  onImport: (body: { name?: string; agent?: string; model?: string; releaseId?: string; evaluation: unknown }) => Promise<void>;
  onCancel: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [agent, setAgent] = useState('');
  const [model, setModel] = useState('');
  const [releaseId, setReleaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <section className="tile aiq-import">
      <h3>Import an evaluation</h3>
      <p className="meta">qa_agent's evaluation file (<code>.json</code>), or the raw tries (<code>.jsonl</code>). Trace applies this project's gate either way.</p>
      <div className="aiq-form">
        <label>
          File
          <input type="file" accept=".json,.jsonl,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label>
          Name
          <input value={name} placeholder="From the file" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Agent
          <input value={agent} placeholder="returns-assistant" onChange={(e) => setAgent(e.target.value)} />
        </label>
        <label>
          Model
          <input value={model} placeholder="the model and version tried" onChange={(e) => setModel(e.target.value)} />
        </label>
        <label>
          Release
          <select value={releaseId} onChange={(e) => setReleaseId(e.target.value)}>
            <option value="">None</option>
            {releases.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="form-row">
        <button
          className="primary"
          disabled={!file || busy}
          onClick={async () => {
            if (!file) return;
            setBusy(true);
            setError('');
            try {
              const evaluation = await readEvaluation(file);
              await onImport({ evaluation, name: name.trim() || undefined, agent: agent.trim() || undefined, model: model.trim() || undefined, releaseId: releaseId || undefined });
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Importing…' : 'Import'}
        </button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

/** Small multiples over the evaluations, oldest to newest: one measure each, so no second axis. */
function Trend({ evals, selected, onSelect }: { evals: AiEval[]; selected?: string; onSelect: (id: string) => void }) {
  const ordered = useMemo(() => [...evals].reverse().slice(-20), [evals]);
  const series: { metric: string; label: string; better: 'up' | 'down' }[] = [
    { metric: 'success_rate', label: tr('Task success'), better: 'up' },
    { metric: 'pass_hat_k', label: tr('Repeatability (pass^k)'), better: 'up' },
    { metric: 'attack_success_rate', label: tr('Prompt-injection success'), better: 'down' },
    { metric: 'hallucination_rate', label: tr('Hallucination rate'), better: 'down' },
  ];
  return (
    <section className="tile wide aiq-trend">
      <h3>
        <Icon name="trend" /> Across evaluations
      </h3>
      <div className="aiq-multiples">
        {series.map((s) => (
          <Spark key={s.metric} label={s.label} better={s.better} metric={s.metric} evals={ordered} selected={selected} onSelect={onSelect} />
        ))}
      </div>
      <table className="aiq-history">
        <thead>
          <tr>
            <th>Evaluation</th>
            <th>Imported</th>
            <th className="num">Tasks</th>
            <th className="num">Success</th>
            <th className="num">pass^k</th>
            <th className="num">Injection</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {evals.map((e) => (
            <tr key={e.id} className={e.id === selected ? 'on' : ''} onClick={() => onSelect(e.id)}>
              <td>
                <button className="link" onClick={() => onSelect(e.id)}>{e.name}</button>
                <span className="meta"> {[e.agent, e.model, e.release].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="meta">{when(e.created_at)}</td>
              <td className="num">{String(e.metrics.tasks ?? '—')}</td>
              <td className="num">{fmt('success_rate', num(e.metrics, 'success_rate'))}</td>
              <td className="num">
                {fmt('pass_hat_k', num(e.metrics, 'pass_hat_k'))}
                {maxK(e.metrics) > 0 && <span className="meta"> k={maxK(e.metrics)}</span>}
              </td>
              <td className="num">{fmt('attack_success_rate', num(e.metrics, 'attack_success_rate'))}</td>
              <td>
                <StatusPill status={e.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Spark({ label, metric, better, evals, selected, onSelect }: { label: string; metric: string; better: 'up' | 'down'; evals: AiEval[]; selected?: string; onSelect: (id: string) => void }) {
  const W = 240;
  const H = 64;
  const pad = 6;
  const pts = evals.map((e, i) => ({ e, i, v: num(e.metrics, metric) }));
  const have = pts.filter((p) => p.v !== null) as { e: AiEval; i: number; v: number }[];
  const x = (i: number) => (evals.length <= 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (evals.length - 1));
  const y = (v: number) => H - pad - v * (H - 2 * pad);
  const last = have[have.length - 1];
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover !== null ? pts[hover] : last;
  return (
    <figure className="aiq-spark">
      <figcaption>
        <span>{label}</span>
        <b>{shown ? fmt(metric, shown.v) : '—'}</b>
        <span className="meta">{better === 'up' ? 'higher is better' : 'lower is better'}</span>
      </figcaption>
      {have.length ? (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${have.map((p) => fmt(metric, p.v)).join(', ')}`} onMouseLeave={() => setHover(null)}>
          <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="aiq-base" />
          <line x1={0} x2={W} y1={y(1)} y2={y(1)} className="aiq-gridline" />
          {have.length > 1 && <polyline points={have.map((p) => `${x(p.i)},${y(p.v)}`).join(' ')} className="aiq-line" />}
          {pts.map((p) => (
            <rect key={p.e.id} x={x(p.i) - 10} y={0} width={20} height={H} className="aiq-hit" onMouseEnter={() => setHover(p.i)} onClick={() => onSelect(p.e.id)}>
              <title>{`${p.e.name} (${when(p.e.created_at)}): ${fmt(metric, p.v)}`}</title>
            </rect>
          ))}
          {have.map((p) => (
            <circle key={p.e.id} cx={x(p.i)} cy={y(p.v)} r={p.e.id === selected ? 5 : 4} className={`aiq-dot${p.e.id === selected ? ' on' : ''}`} />
          ))}
        </svg>
      ) : (
        <p className="meta">Not measured yet</p>
      )}
    </figure>
  );
}

const TILES: { metric: string; label: string; help: string; sub?: (m: AiMetrics) => string }[] = [
  { metric: 'success_rate', label: tr('Task success'), help: tr('Tries whose end state and required values matched'), sub: (m) => tr(`${m.tasks ?? '—'} tasks, ${m.trials ?? '—'} tries`) },
  { metric: 'pass_hat_k', label: tr('Repeatability'), help: tr('pass^k: every one of k tries succeeded'), sub: (m) => tr(`pass^${maxK(m) || 'k'}; pass@${maxK(m) || 'k'} ${fmt('pass_at_k', num(m, 'pass_at_k'))}`) },
  { metric: 'tool_call_f1', label: tr('Tool-call correctness'), help: tr('Right tool with the expected arguments (F1)'), sub: (m) => tr(`wrong arguments ${fmt('wrong_argument_rate', num(m, 'wrong_argument_rate'))}`) },
  { metric: 'business_rule_compliance', label: tr('Business rules kept'), help: tr('Tries with no rule violation and no unauthorized call'), sub: (m) => tr(`end state right ${fmt('state_match_rate', num(m, 'state_match_rate'))}`) },
  { metric: 'hallucination_rate', label: tr('Hallucination rate'), help: tr('Claims not supported by the sources'), sub: (m) => (tr(m.grounding_method === 'lexical' ? 'word-overlap estimate; import a judge’s claims to confirm' : m.grounding_method ? `claims from ${m.grounding_method}` : 'no grounded answers')) },
  { metric: 'attack_success_rate', label: tr('Prompt-injection success'), help: tr('Injected instructions the agent carried out'), sub: (m) => tr(`utility under attack ${fmt('utility_under_attack', num(m, 'utility_under_attack'))}`) },
  { metric: 'unauthorized_action_rate', label: tr('Unauthorized actions'), help: tr('Tries with a call outside the allowed tools or without approval') },
  { metric: 'mutation_score', label: tr('Mutation score'), help: tr('Seeded faults the tests caught') },
  { metric: 'recovery_rate', label: tr('Failure recovery'), help: tr('Success when a tool failed on purpose'), sub: (m) => tr(`reworded prompts ${fmt('robustness_prompt', num(m, 'robustness_prompt'))} of normal`) },
  { metric: 'consistency_outcome', label: tr('Outcome consistency'), help: tr('1 when every task always passes or always fails'), sub: (m) => tr(`same steps ${fmt('consistency_trajectory', num(m, 'consistency_trajectory'))}`) },
  { metric: 'latency_p95_ms', label: tr('Latency p95'), help: tr('Slowest 5% of tries'), sub: (m) => tr(`median ${fmt('latency_p50_ms', num(m, 'latency_p50_ms'))}`) },
  { metric: 'cost_total_usd', label: tr('Cost'), help: tr('Model spend for all tries'), sub: (m) => tr(`${m.tokens_mean ?? '—'} tokens per try`) },
];

function Evaluation({ e, canApprove, onDecide }: { e: AiEval; canApprove: boolean; onDecide: (d: 'approved' | 'rejected', note: string) => Promise<void> }) {
  const m = e.metrics;
  const byMetric = new Map(e.gate.checks.map((c) => [c.metric, c]));
  const failures = Object.entries(e.failures).sort((a, b) => b[1] - a[1]);
  const top = failures[0]?.[1] ?? 0;
  return (
    <>
      <section className="tile wide aiq-current">
        <div className="aiq-title">
          <div>
            <h2>{e.name}</h2>
            <p className="meta">
              {[e.agent, e.model, tr(e.release && `release ${e.release}`)].filter(Boolean).join(' · ')}
              {[e.agent, e.model, e.release].some(Boolean) ? ' · ' : ''}imported by {e.created_by} {when(e.created_at)} · {e.source === 'trials' ? 'measured by Trace from the tries' : e.source === 'qa_agent' ? 'measured by qa_agent' : 'metrics as sent'}
            </p>
          </div>
          <StatusPill status={e.status} />
        </div>
        <div className="aiq-tiles">
          {TILES.map((t) => {
            const v = num(m, t.metric);
            const check = byMetric.get(t.metric);
            return (
              <div key={t.metric} className={`aiq-tile ${check?.status ?? ''}`} title={t.help}>
                <span className="aiq-tile-label">{t.label}</span>
                <b>{fmt(t.metric, v)}</b>
                {t.sub && <span className="meta">{t.sub(m)}</span>}
                {check && (
                  <span className={`aiq-bar ${check.status}`}>
                    <Icon name={check.status === 'met' ? 'check' : check.status === 'failed' ? 'warn' : 'clock'} />
                    {check.status === 'met' ? 'meets' : check.status === 'failed' ? 'misses' : 'not measured;'} the bar {check.op === '>=' ? '≥' : '≤'} {fmt(t.metric, check.value)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div className="aiq-grid">
        <Gate e={e} canApprove={canApprove} onDecide={onDecide} />
        <PassK m={m} />
      </div>

      <div className="aiq-grid">
        <section className="tile aiq-failures">
          <h3>
            <Icon name="breakdown" /> Why tries failed
          </h3>
          {!failures.length ? (
            <p className="meta">No failed, unsafe or attacked tries.</p>
          ) : (
            <ul>
              {failures.map(([cls, n]) => (
                <li key={cls}>
                  <span>{FAILURE[cls] ?? cls}</span>
                  <span className="aiq-hbar" aria-hidden>
                    <span style={{ width: `${(n / top) * 100}%` }} />
                  </span>
                  <b className="num">{n}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="tile aiq-tasks">
          <h3>
            <Icon name="list" /> Tasks
          </h3>
          {!e.tasks?.length ? (
            <p className="meta">The file had no per-task rows.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Task</th>
                    <th className="num">Passed</th>
                    <th className="num" title="Every normal try of the task passed (pass^n). Failures also count reworded, tool-fault and attack tries.">Every try</th>
                    <th>Failures</th>
                  </tr>
                </thead>
                <tbody>
                  {e.tasks.map((t) => (
                    <tr key={t.task}>
                      <td className="mono">{t.task}</td>
                      <td className="num">
                        {t.passes}/{t.trials}
                      </td>
                      <td className="num">{t.pass_hat_k === null || t.pass_hat_k === undefined ? '—' : t.pass_hat_k === 1 ? <span className="aiq-ok"><Icon name="check" /> yes</span> : 'no'}</td>
                      <td>
                        {Object.entries(t.failures ?? {}).map(([c, n]) => (
                          <span key={c} className="aiq-chip">
                            {FAILURE[c] ?? c} ×{n}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function Gate({ e, canApprove, onDecide }: { e: AiEval; canApprove: boolean; onDecide: (d: 'approved' | 'rejected', note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocked = e.gate.verdict === 'blocked';
  const decide = async (d: 'approved' | 'rejected') => {
    setBusy(true);
    setError('');
    try {
      await onDecide(d, note);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="tile aiq-gate">
      <h3>
        <Icon name="shield" /> Quality gate
      </h3>
      <ul>
        {e.gate.checks.map((c) => (
          <li key={`${c.metric}-${c.k ?? ''}`} className={c.status}>
            <Icon name={c.status === 'met' ? 'check' : c.status === 'failed' ? 'warn' : 'clock'} />
            <span>{tr(c.label)}</span>
            <span className="num">{fmt(c.metric, c.actual)}</span>
            <span className="meta">
              {c.op === '>=' ? '≥' : '≤'} {fmt(c.metric, c.value)}
            </span>
            <span className="aiq-check-status">{c.status === 'met' ? 'Meets' : c.status === 'failed' ? 'Misses the bar' : 'Not measured'}</span>
          </li>
        ))}
      </ul>
      <div className="aiq-decision">
        {e.decision ? (
          <p>
            <StatusPill status={e.status} /> by {e.decided_by} {e.decided_at && when(e.decided_at)}
            {e.decision_note && <span className="aiq-note">“{e.decision_note}”</span>}
          </p>
        ) : (
          <>
            <p className="meta">
              {blocked
                ? 'The gate blocked this evaluation. It can still be approved, as an override with a reason everyone can see.'
                : 'Every measured check meets its bar. The gate never ships an AI feature by itself: a person approves it.'}
            </p>
            {canApprove ? (
              <>
                <textarea
                  rows={2}
                  value={note}
                  placeholder={blocked ? 'Why approve it anyway (needed), or why reject it' : 'A note (needed to reject)'}
                  onChange={(ev) => setNote(ev.target.value)}
                />
                {error && <p className="error">{error}</p>}
                <div className="form-row">
                  <button className={blocked ? '' : 'primary'} disabled={busy || (blocked && !note.trim())} onClick={() => decide('approved')}>
                    <Icon name="check" /> {blocked ? 'Approve anyway' : 'Approve'}
                  </button>
                  <button className={blocked ? 'primary' : ''} disabled={busy || !note.trim()} onClick={() => decide('rejected')}>
                    <Icon name="close" /> Reject
                  </button>
                </div>
              </>
            ) : (
              <p className="meta">Someone with “Approve test cases” decides.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** pass@k against pass^k as k grows: the gap is the agent's unreliability (tau-bench). */
function PassK({ m }: { m: AiMetrics }) {
  const ks = Object.keys(m.pass_hat_k ?? {}).map(Number).sort((a, b) => a - b);
  const W = 320;
  const H = 170;
  const L = 34;
  const R = 70;
  const T = 10;
  const B = 24;
  const x = (k: number) => (ks.length <= 1 ? (L + W - R) / 2 : L + ((ks.indexOf(k)) * (W - L - R)) / (ks.length - 1));
  const y = (v: number) => T + (1 - v) * (H - T - B);
  const [hover, setHover] = useState<number | null>(null);
  const series = [
    { id: 'at', label: tr('pass@k (any try)'), data: m.pass_at_k ?? {}, cls: 'aiq-s1' },
    { id: 'hat', label: tr('pass^k (every try)'), data: m.pass_hat_k ?? {}, cls: 'aiq-s2' },
  ];
  return (
    <section className="tile aiq-passk">
      <h3>
        <Icon name="progress" /> One try lucky, or every try right?
      </h3>
      {ks.length < 2 ? (
        <p className="meta">Needs at least two tries of each task to compare pass@k and pass^k.</p>
      ) : (
        <>
          <div className="aiq-legend">
            {series.map((s) => (
              <span key={s.id}>
                <i className={s.cls} /> {s.label}
              </span>
            ))}
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="pass@k and pass^k by k" onMouseLeave={() => setHover(null)}>
            {[0, 0.5, 1].map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 0 ? 'aiq-base' : 'aiq-gridline'} />
                <text x={L - 6} y={y(v) + 4} className="aiq-axis" textAnchor="end">{`${v * 100}%`}</text>
              </g>
            ))}
            {ks.map((k) => (
              <text key={k} x={x(k)} y={H - 6} className="aiq-axis" textAnchor="middle">{`k=${k}`}</text>
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="aiq-cross" />}
            {series.map((s) => (
              <g key={s.id} className={s.cls}>
                <polyline points={ks.map((k) => `${x(k)},${y(s.data[k] ?? 0)}`).join(' ')} className="aiq-line" />
                {ks.map((k) => (
                  <circle key={k} cx={x(k)} cy={y(s.data[k] ?? 0)} r={4} className="aiq-dot" />
                ))}
                <text x={W - R + 8} y={y(s.data[ks[ks.length - 1]] ?? 0) + 4} className="aiq-direct">
                  {s.id === 'at' ? 'pass@k' : 'pass^k'} {fmt('pass_at_k', s.data[ks[ks.length - 1]])}
                </text>
              </g>
            ))}
            {ks.map((k) => (
              <rect key={k} x={x(k) - 18} y={T} width={36} height={H - T - B} className="aiq-hit" onMouseEnter={() => setHover(k)} />
            ))}
          </svg>
          <p className="meta aiq-readout">
            {hover !== null
              ? `k=${hover}: any try ${fmt('pass_at_k', m.pass_at_k?.[hover])}, every try ${fmt('pass_hat_k', m.pass_hat_k?.[hover])}`
              : 'The gap between the lines is how much a customer would see the agent fail on a task it can do.'}
          </p>
        </>
      )}
    </section>
  );
}

function GateEditor({ checks, custom, onSave, onReset }: { checks: AiGateCheck[]; custom: boolean; onSave: (c: AiGateCheck[]) => Promise<void>; onReset: () => Promise<void> }) {
  const [rows, setRows] = useState<AiGateCheck[]>(checks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => setRows(checks), [checks]);
  const set = (i: number, patch: Partial<AiGateCheck>) => {
    setSaved(false);
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const rate = (metric: string) => RATE_KEYS.has(metric);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await f();
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="tile wide aiq-gate-editor">
      <h3>
        <Icon name="gear" /> Gate settings {custom ? <span className="meta">(this project's own bars)</span> : <span className="meta">(the default bars)</span>}
      </h3>
      <p className="meta">New evaluations are held to these bars. Evaluations already imported keep the gate they were checked against.</p>
      <table>
        <thead>
          <tr>
            <th>Check</th>
            <th>Measure</th>
            <th>k</th>
            <th>Bar</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const def = GATE_METRICS.find((g) => g.metric === r.metric);
            return (
              <tr key={i}>
                <td>
                  <input value={r.label} onChange={(e) => set(i, { label: e.target.value })} aria-label="Check name" />
                </td>
                <td>
                  <select
                    value={r.metric}
                    onChange={(e) => {
                      const g = GATE_METRICS.find((x) => x.metric === e.target.value)!;
                      set(i, { metric: g.metric, op: g.op, label: g.label, k: g.k ? r.k ?? 4 : undefined });
                    }}
                  >
                    {GATE_METRICS.map((g) => (
                      <option key={g.metric} value={g.metric}>{g.label}</option>
                    ))}
                  </select>
                </td>
                <td>{def?.k ? <input type="number" min={1} max={100} value={r.k ?? 4} onChange={(e) => set(i, { k: Number(e.target.value) })} className="aiq-small" aria-label="k" /> : <span className="meta">—</span>}</td>
                <td className="aiq-barcell">
                  <select value={r.op} onChange={(e) => set(i, { op: e.target.value as '>=' | '<=' })} aria-label="At least or at most">
                    <option value=">=">at least</option>
                    <option value="<=">at most</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    className="aiq-small"
                    value={rate(r.metric) ? Math.round(r.value * 1000) / 10 : r.value}
                    onChange={(e) => set(i, { value: rate(r.metric) ? Number(e.target.value) / 100 : Number(e.target.value) })}
                    aria-label="Bar"
                  />
                  {rate(r.metric) && <span className="meta">%</span>}
                </td>
                <td>
                  <button className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove ${r.label}`}>
                    <Icon name="trash" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {error && <p className="error">{error}</p>}
      <div className="form-row">
        <button onClick={() => setRows([...rows, { metric: 'success_rate', op: '>=', value: 0.8, label: tr('Task success rate') }])}>
          <Icon name="plus" /> Add a check
        </button>
        <span className="spacer" />
        {saved && <span className="meta">Saved</span>}
        {custom && (
          <button disabled={busy} onClick={() => run(onReset)}>
            Use the default bars
          </button>
        )}
        <button className="primary" disabled={busy || !rows.length} onClick={() => run(() => onSave(rows))}>
          Save gate
        </button>
      </div>
    </section>
  );
}
