import { useEffect, useRef, useState } from 'react';
import type { Api, StepEvidence } from './api';
import { tr } from './i18n';
import { Icon } from './icons';
import { useKeys } from './PictureCompare';
import './pictures.css';

const PACE = 1600;

/** The pictures of a case's steps one after another, to watch what the runner did. */
export function StepPlayer({ api, title, steps, onClose }: { api: Api; title: string; steps: StepEvidence[]; onClose: () => void }) {
  const shown = steps.filter((s) => s.shot);
  const [at, setAt] = useState(0);
  const [running, setRunning] = useState(true);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement>(null);
  const ids = shown.map((s) => s.shot!).join();
  useEffect(() => {
    let gone = false;
    const made: string[] = [];
    for (const id of ids.split(',')) {
      api.shot(id).then((u) => {
        if (gone) return URL.revokeObjectURL(u);
        made.push(u);
        setUrls((all) => ({ ...all, [id]: u }));
      }, () => {});
    }
    return () => {
      gone = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [api, ids]);
  const step = shown[at];
  const url = urls[step.shot!];
  const last = at === shown.length - 1;
  useEffect(() => {
    if (!running || !url) return;
    if (last) return setRunning(false);
    const t = setTimeout(() => setAt(at + 1), PACE);
    return () => clearTimeout(t);
  }, [running, url, at, last]);
  useEffect(() => box.current?.focus(), []);
  const go = (to: number) => (setRunning(false), setAt(Math.max(0, Math.min(shown.length - 1, to))));
  useKeys((key) => {
    if (key === 'Escape') onClose();
    if (key === 'ArrowRight') go(at + 1);
    if (key === 'ArrowLeft') go(at - 1);
  });
  return (
    <div className="modal-back pic-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="pic-dialog player" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}
      >
        <div className="pic-head">
          <h3>{title}</h3>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="player-screen">{url && <img src={url} alt={tr(`Step ${step.step}`)} />}</div>
        <p className={`player-step ${step.status}`}><b>Step {step.step}</b> {step.action || step.expected}</p>
        <div className="player-bar">
          <button className="icon-btn" aria-label={running ? 'Pause' : 'Play'} onClick={() => (last && !running && setAt(0), setRunning(!running))}><Icon name={running ? 'pause' : 'play'} /></button>
          <div className="player-ticks">
            {shown.map((s, i) => (
              <button key={s.step} className={`${s.status} ${i <= at ? 'seen' : ''}`} aria-label={tr(`Step ${s.step}`)} aria-current={i === at} onClick={() => go(i)} />
            ))}
          </div>
          <span className="meta">{at + 1} of {shown.length}</span>
        </div>
      </div>
    </div>
  );
}
