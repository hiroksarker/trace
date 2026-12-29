import { useEffect, useRef, useState } from 'react';
import type { Api, StepEvidence } from './api';
import { tr } from './i18n';
import { Icon } from './icons';
import { useKeys } from './PictureCompare';
import './pictures.css';

const PACE = 1600;

/** The pictures of a case's steps one after another, to watch what the runner did. */
export function StepPlayer({ api, title, steps, onClose, onResult }: { api: Api; title: string; steps: StepEvidence[]; onClose: () => void; onResult?: () => void }) {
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
          {onResult && <button className="link player-result" onClick={onResult}>Open the result</button>}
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

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The video of a test, with its steps underneath to jump to. Opens at the step that failed. */
export function VideoPlayer({ api, id, title, steps, onClose, onResult }: { api: Api; id: string; title: string; steps: StepEvidence[]; onClose: () => void; onResult?: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(0);
  const [running, setRunning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    let made = '';
    api.video(id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), (e: Error) => !gone && setError(e.message));
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, id]);
  useEffect(() => box.current?.focus(), []);
  const timed = steps.filter((s) => s.at !== undefined);
  const at = timed.filter((s) => s.at! / 1000 <= now + 0.05).length - 1;
  const step = timed[Math.max(0, at)];
  const seek = (seconds: number) => {
    if (video.current) video.current.currentTime = Math.max(0, Math.min(seconds, length));
    setNow(seconds);
  };
  const jump = (to: number) => timed[to] && seek(timed[to].at! / 1000);
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) return v.pause();
    if (v.ended) seek(0);
    void v.play().catch(() => {});
  };
  useKeys((key) => {
    if (key === 'Escape') onClose();
    if (key === 'ArrowRight') jump(at + 1);
    if (key === 'ArrowLeft') jump(Math.max(0, at - 1));
  });
  const failed = timed.find((s) => s.status === 'failed');
  return (
    <div className="modal-back pic-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pic-dialog player" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <div className="pic-head">
          <h3>{title}</h3>
          {onResult && <button className="link player-result" onClick={onResult}>Open the result</button>}
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="player-screen">
          {url && (
            <video
              ref={video} src={url} muted playsInline aria-label={title} onClick={toggle}
              onLoadedMetadata={(e) => {
                setLength(e.currentTarget.duration);
                // A little before the failure, to see what led up to it.
                if (failed) e.currentTarget.currentTime = Math.max(0, failed.at! / 1000 - 1);
                void e.currentTarget.play().catch(() => {});
              }}
              onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onPlay={() => setRunning(true)} onPause={() => setRunning(false)}
            />
          )}
        </div>
        {step && <p className={`player-step ${step.status}`}><b>Step {step.step}</b> {step.action || step.expected}{step.note && <span className="player-note"> {step.note}</span>}</p>}
        <div className="player-bar">
          <button className="icon-btn" aria-label={running ? 'Pause' : 'Play'} onClick={toggle}><Icon name={running ? 'pause' : 'play'} /></button>
          <div className="video-track">
            <input type="range" min={0} max={length || 1} step={0.05} value={now} aria-label="Where in the video" onChange={(e) => seek(Number(e.target.value))} />
            {length > 0 && timed.map((s) => (
              <button
                key={s.step} className={`video-mark ${s.status}`} style={{ left: `${Math.min(100, (s.at! / 10 / length))}%` }} title={tr(`Step ${s.step}`)}
                aria-label={tr(`Step ${s.step}`)} onClick={() => seek(s.at! / 1000)}
              />
            ))}
          </div>
          <span className="meta">{clock(now)} / {clock(length)}</span>
        </div>
      </div>
    </div>
  );
}
