import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ActivityDay, Insight, ResultStatus } from '../api';
import { locale } from '../i18n';
import { STATUS } from '../TestRun';
import { daysBetween, longDay, shortDay } from './words';

/** The width an element has on the page, so a chart's text keeps its size. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round numbers for an axis from 0. */
export function ticks(max: number, want = 4): number[] {
  const rough = Math.max(1, max / want);
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * unit).find((s) => s >= rough)!);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

const HEIGHT = 230;
const PAD = { top: 22, right: 18, bottom: 26, left: 38 };

/** Tests left at the end of each day, and where the pace leads. */
export function Burndown({ progress, due }: Pick<Insight, 'progress' | 'due'>) {
  const [box, width] = useWidth();
  const [on, setOn] = useState<number | null>(null);
  const { points, forecast } = progress;
  const first = points[0].day;
  const last = points.at(-1)!;
  const done = forecast.state === 'on_track' || forecast.state === 'late' ? forecast.date : null;
  const known = Math.max(daysBetween(first, last.day), done ? daysBetween(first, done) : 0, 1);
  // A due date far away would squeeze the days that count into a corner; the numbers above the chart name it.
  const dueAt = due ? daysBetween(first, due) : null;
  const showDue = dueAt !== null && dueAt > 0 && dueAt <= known * 2;
  const days = Math.max(known, showDue ? dueAt : 0);
  const steps = ticks(Math.max(...points.map((p) => p.left), 1));
  const top = steps.at(-1)!;
  const x = (day: number) => PAD.left + (day / days) * (width - PAD.left - PAD.right);
  const y = (left: number) => PAD.top + (1 - left / top) * (HEIGHT - PAD.top - PAD.bottom);
  // The start of the first day and its end are one day apart on the line, but share a date.
  const at = points.map((p, i) => ({ ...p, x: x(i === 0 ? 0 : Math.max(daysBetween(first, p.day), i === 1 && p.day === first ? Math.min(0.5, days / 8) : 0)), y: y(p.left) }));
  const line = at.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const end = at.at(-1)!;
  const every = Math.max(1, Math.ceil(days / Math.max(2, Math.floor((width - 60) / 90))));
  const marks = Array.from({ length: Math.floor(days / every) + 1 }, (_, i) => i * every);
  const dayAt = (n: number) => new Date(Date.parse(first) + n * 86_400_000).toISOString().slice(0, 10);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setOn(at.reduce((best, p, i) => (Math.abs(p.x - px) < Math.abs(at[best].x - px) ? i : best), 0));
  };
  const tip = on === null ? null : at[on];
  return (
    <div className="ti-chart" ref={box}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`} width={width} height={HEIGHT} role="img" onPointerMove={move} onPointerLeave={() => setOn(null)}
        aria-label={done ? `${last.left} tests left, all done around ${shortDay(done)}` : `${last.left} tests left`}
      >
        {steps.map((s) => (
          <g key={s}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(s)} y2={y(s)} />
            <text className="tick" x={PAD.left - 8} y={y(s) + 4} textAnchor="end">{s.toLocaleString(locale)}</text>
          </g>
        ))}
        {marks.map((m) => (
          <text key={m} className="tick" x={x(m)} y={HEIGHT - 6} textAnchor={m === 0 ? 'start' : x(m) > width - 40 ? 'end' : 'middle'}>{shortDay(dayAt(m))}</text>
        ))}
        {showDue && (
          <g>
            <line className="due" x1={x(dueAt)} x2={x(dueAt)} y1={PAD.top} y2={y(0)} />
            <text className="tick strong" x={x(dueAt)} y={14} textAnchor={x(dueAt) > width - 60 ? 'end' : 'middle'}>{`Due ${shortDay(due!)}`}</text>
          </g>
        )}
        <path className="wash" d={`${line} L${end.x.toFixed(1)} ${y(0)} L${at[0].x} ${y(0)} Z`} />
        {done && <path className="ahead" d={`M${end.x} ${end.y} L${x(daysBetween(first, done))} ${y(0)}`} />}
        <path className="line" d={line} />
        <circle className="dot" cx={end.x} cy={end.y} r={4.5} />
        {!tip && <text className="value" x={end.x + (end.x > width - 80 ? -10 : 10)} y={end.y - 8} textAnchor={end.x > width - 80 ? 'end' : 'start'}>{`${last.left} left`}</text>}
        {tip && (
          <g>
            <line className="cross" x1={tip.x} x2={tip.x} y1={PAD.top} y2={y(0)} />
            <circle className="dot" cx={tip.x} cy={tip.y} r={5} />
          </g>
        )}
      </svg>
      {tip && (
        <div className="ti-tip" style={{ left: Math.min(Math.max(tip.x, 70), width - 70), top: Math.max(tip.y - 56, 0) }}>
          <b>{`${tip.left} left`}</b>
          <span>{on === 0 ? `Start, ${shortDay(tip.day)}` : longDay(tip.day)}</span>
        </div>
      )}
      <details className="ti-table">
        <summary>Show as a table</summary>
        <table className="results compact">
          <thead><tr><th>Day</th><th className="num">Tests left</th></tr></thead>
          <tbody>
            {points.slice(1).map((p) => <tr key={p.day}><td>{shortDay(p.day)}</td><td className="num">{p.left}</td></tr>)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const STACK = ['passed', 'skipped', 'retest', 'blocked', 'failed'] as const satisfies ResultStatus[];
const sum = (d: ActivityDay) => STACK.reduce((n, s) => n + d[s], 0);

/** Results recorded on each day, by status. */
export function DayBars({ days }: { days: ActivityDay[] }) {
  const [box, width] = useWidth();
  const [on, setOn] = useState<number | null>(null);
  const steps = ticks(Math.max(...days.map(sum), 1), 3);
  const top = steps.at(-1)!;
  const slot = (width - PAD.left - PAD.right) / days.length;
  const bar = Math.min(24, Math.max(3, slot - 4));
  const h = 190;
  const plot = h - 16 - PAD.bottom;
  const y = (n: number) => 16 + (1 - n / top) * plot;
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((width - 60) / 80))));
  const used = STACK.filter((s) => days.some((d) => d[s]));
  const tip = on === null ? null : days[on];
  return (
    <div className="ti-chart" ref={box}>
      <svg viewBox={`0 0 ${width} ${h}`} width={width} height={h} role="img" aria-label="Results recorded on each day, by status" onPointerLeave={() => setOn(null)}>
        {steps.map((s) => (
          <g key={s}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(s)} y2={y(s)} />
            <text className="tick" x={PAD.left - 8} y={y(s) + 4} textAnchor="end">{s.toLocaleString(locale)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const left = PAD.left + i * slot + (slot - bar) / 2;
          let base = 0;
          const parts = STACK.filter((s) => d[s]).map((s) => {
            const from = base;
            base += d[s];
            return { s, y0: y(from), y1: y(base) };
          });
          return (
            <g key={d.day} onPointerEnter={() => setOn(i)}>
              <rect className={on === i ? 'slot on' : 'slot'} x={PAD.left + i * slot} y={16} width={slot} height={plot} />
              {parts.map((p, n) => {
                const gap = n ? 2 : 0;
                const tall = Math.max(1.5, p.y0 - p.y1 - gap);
                const r = n === parts.length - 1 ? Math.min(4, tall, bar / 2) : 0;
                const b = p.y0 - gap;
                return (
                  <path
                    key={p.s} fill={STATUS[p.s].color}
                    d={`M${left} ${b} V${b - tall + r} Q${left} ${b - tall} ${left + r} ${b - tall} H${left + bar - r} Q${left + bar} ${b - tall} ${left + bar} ${b - tall + r} V${b} Z`}
                  />
                );
              })}
              {i % every === 0 && <text className="tick" x={left + bar / 2} y={h - 6} textAnchor="middle">{shortDay(d.day)}</text>}
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className="ti-tip" style={{ left: Math.min(Math.max(PAD.left + (on! + 0.5) * slot, 80), width - 80), top: 0 }}>
          <b>{longDay(tip.day)}</b>
          {STACK.filter((s) => tip[s]).map((s) => <span key={s}><i style={{ background: STATUS[s].color }} />{STATUS[s].label}: {tip[s]}</span>)}
          {!sum(tip) && <span>No results</span>}
        </div>
      )}
      <div className="ti-legend">
        {used.map((s) => <span key={s}><i style={{ background: STATUS[s].color }} />{STATUS[s].label}</span>)}
      </div>
    </div>
  );
}
