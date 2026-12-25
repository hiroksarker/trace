import { tr } from './i18n';

/** Small shared marks: priority bars, the readiness ring and a labelled meter. */

/** Linear-style priority mark: three bars filled to the item's priority, or an orange square for urgent. */
export function Priority({ level }: { level: string }) {
  if (!level || level === 'none') return null;
  const label = tr(`${tr(level[0].toUpperCase() + level.slice(1))} priority`);
  if (level === 'urgent')
    return (
      <svg className="prio urgent" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
        <title>{label}</title>
        <rect x="1" y="1" width="12" height="12" rx="3" />
        <path d="M7 4v3.6M7 9.8v.2" />
      </svg>
    );
  const on = level === 'high' ? 3 : level === 'medium' ? 2 : 1;
  return (
    <svg className="prio" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
      <title>{label}</title>
      {[0, 1, 2].map((n) => (
        <rect key={n} x={1.5 + n * 4.25} y={9 - n * 3} width="2.75" height={4 + n * 3} rx="1" className={n < on ? 'on' : ''} />
      ))}
    </svg>
  );
}

/** A ring that fills to the readiness score, colored by the verdict. */
export function ScoreRing({ score, verdict }: { score: number; verdict: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <svg className={`ring ${verdict}`} width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`Readiness ${score} of 100`}>
      <circle cx="32" cy="32" r={r} className="ring-track" />
      <circle cx="32" cy="32" r={r} className="ring-fill" strokeDasharray={`${(c * Math.min(100, Math.max(0, score))) / 100} ${c}`} transform="rotate(-90 32 32)" />
      <text x="32" y="37" textAnchor="middle">{score}</text>
    </svg>
  );
}

/** One readiness part as a labelled meter. */
export function Meter({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="meter-row">
      <span>{label}</span>
      <div className="meter-track"><i className={pct >= 80 ? 'good' : pct >= 50 ? 'warn' : 'bad'} style={{ width: `${pct}%` }} /></div>
      <b>{pct}%</b>
    </div>
  );
}

/** Trace's mark: a test signal that steps up from a story to a passing release. */
export function LogoMark() {
  return (
    <svg className="logo-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect width="28" height="28" rx="7" />
      <path d="M6 18.5h4l2.5-7 3 9 2.5-5h4" />
      <circle cx="22" cy="15.5" r="1.6" />
    </svg>
  );
}
