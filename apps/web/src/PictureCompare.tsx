import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, TestPicture } from './api';
import { tr } from './i18n';
import { Icon } from './icons';
import './pictures.css';

/** An image that needs the sign-in to load, as an address on this page. */
function usePicture(api: Api, projectKey: string, p: TestPicture, which: 'approved' | 'latest'): string {
  const version = which === 'approved' ? p.approvedVersion : p.latestVersion;
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!version) return setUrl('');
    let gone = false;
    let made = '';
    api.pictureFile(projectKey, p.id, which, version).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, projectKey, p.id, which, version]);
  return url;
}

/** The image with a box around each part that changed. */
function Marked({ url, alt, areas }: { url: string; alt: string; areas: TestPicture['areas'] }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  if (!url) return <div className="pic-frame loading" />;
  return (
    <div className="pic-frame">
      <img src={url} alt={alt} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      {size && areas.map((a, i) => (
        <span
          key={i} className="pic-area"
          style={{ left: `${(a.x / size.w) * 100}%`, top: `${(a.y / size.h) * 100}%`, width: `${(a.width / size.w) * 100}%`, height: `${(a.height / size.h) * 100}%` }}
        />
      ))}
    </div>
  );
}

const share = (x: number) => (x < 0.001 ? tr('Under 0.1% changed') : tr(`${Number((x * 100).toFixed(x < 0.1 ? 1 : 0))}% changed`));

/** The approved picture next to the newest one, or one over the other with a slider. */
export function PictureCompare({ api, projectKey, picture: p }: { api: Api; projectKey: string; picture: TestPicture }) {
  const [mode, setMode] = useState<'side' | 'slide'>('side');
  const [at, setAt] = useState(50);
  const [marks, setMarks] = useState(true);
  const approved = usePicture(api, projectKey, p, 'approved');
  const latest = usePicture(api, projectKey, p, 'latest');
  const areas = marks ? p.areas : [];
  if (!p.latestVersion || !p.approvedVersion) {
    return <Marked url={approved || latest} alt={p.name} areas={[]} />;
  }
  return (
    <div className="pic-compare">
      <div className="pic-tools">
        <div className="pic-modes" role="radiogroup" aria-label="How to compare">
          <button role="radio" aria-checked={mode === 'side'} onClick={() => setMode('side')}>Side by side</button>
          <button role="radio" aria-checked={mode === 'slide'} onClick={() => setMode('slide')}>Slider</button>
        </div>
        <label className="check-line"><input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} /> Mark what changed</label>
        <span className="meta">{share(p.changed)}</span>
      </div>
      {mode === 'side' ? (
        <div className="pic-pair">
          <figure><figcaption>Approved</figcaption><Marked url={approved} alt={tr('Approved')} areas={areas} /></figure>
          <figure><figcaption>Now</figcaption><Marked url={latest} alt={tr('Now')} areas={areas} /></figure>
        </div>
      ) : (
        <>
        <div className="pic-sides"><span>Approved</span><span>Now</span></div>
        <div className="pic-slide">
          <Marked url={latest} alt={tr('Now')} areas={areas} />
          {approved && <img className="pic-over" src={approved} alt={tr('Approved')} style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />}
          <span className="pic-line" style={{ left: `${at}%` }} />
          <input type="range" min={0} max={100} value={at} aria-label="Approved on the left, now on the right" onChange={(e) => setAt(Number(e.target.value))} />
        </div>
        </>
      )}
      {p.approvedFrom !== p.latestFrom && p.approvedFrom && p.latestFrom && (
        <p className="meta">Taken by different runners ({p.approvedFrom} and {p.latestFrom}). Fonts can look different from one computer to another.</p>
      )}
    </div>
  );
}

/** Yes, no, or forget it. Says the version that was looked at, so a newer picture is never approved unseen. */
export function PictureActions({ api, projectKey, picture: p, onDone }: { api: Api; projectKey: string; picture: TestPicture; onDone: (what: 'approved' | 'bug') => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!p.latestVersion) return null;
  const decide = async (approve: boolean) => {
    setBusy(true);
    setError('');
    try {
      await api.decidePicture(projectKey, p.id, p.latestVersion!, approve);
      onDone(approve ? 'approved' : 'bug');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="pic-actions">
      {error && <span className="error">{error}</span>}
      {p.status === 'changed' && <button disabled={busy} onClick={() => void decide(false)}>It’s a bug</button>}
      <button className="primary" disabled={busy} onClick={() => void decide(true)}>{p.approvedVersion ? 'Approve the new look' : 'Approve'}</button>
    </span>
  );
}

/** Runs for a key pressed anywhere, also after the button that had the focus is gone. */
export function useKeys(onKey: (key: string) => void) {
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const heard = (e: KeyboardEvent) => latest.current(e.key);
    window.addEventListener('keydown', heard);
    return () => window.removeEventListener('keydown', heard);
  }, []);
}

/** One comparison over the page, opened from a step of a run. */
export function PictureDialog({ api, projectKey, id, onClose }: { api: Api; projectKey: string; id: string; onClose: () => void }) {
  const [p, setP] = useState<TestPicture | null>(null);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api.picture(projectKey, id).then(setP, (e: Error) => setError(e.message)), [api, projectKey, id]);
  useEffect(() => void load(), [load]);
  useEffect(() => box.current?.focus(), []);
  useKeys((key) => key === 'Escape' && onClose());
  return (
    <div className="modal-back pic-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pic-dialog" role="dialog" aria-modal="true" aria-label={p?.name ?? tr('Compare')} tabIndex={-1} ref={box}>
        <div className="pic-head">
          <div><h3>{p?.name ?? 'Compare'}</h3>{p && <span className="meta">{p.caseRef} {p.title}</span>}</div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        {error && <p className="error">{error}</p>}
        {p && !p.latestVersion && <p className="meta">The page matches this picture now.</p>}
        {p && <PictureCompare api={api} projectKey={projectKey} picture={p} />}
        {p && <div className="pic-foot"><PictureActions api={api} projectKey={projectKey} picture={p} onDone={() => void load()} /></div>}
      </div>
    </div>
  );
}
