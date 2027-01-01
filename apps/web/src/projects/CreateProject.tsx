import { useEffect, useState } from 'react';
import type { Api } from '../api';
import { DemoProject } from './DemoProject';
import { suggestKey } from './key';

const EXAMPLE = 'SHOP';

/** Makes a project: a name, the short key its tickets start with, and who may open it. */
export function CreateProject({ api, me, taken, onClose, onCreated }: {
  api: Api;
  me: string;
  /** Keys of the projects this person can see, so the suggested key is free. */
  taken: string[];
  onClose: () => void;
  onCreated: (key: string) => void;
}) {
  const [name, setName] = useState('');
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const [access, setAccess] = useState<'private' | 'open'>('private');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = ownKey ?? suggestKey(name, taken);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Create project"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            onCreated((await api.createProject({ key, name: name.trim(), access })).key);
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <h2>Create project</h2>
        <label>
          Name
          <input autoFocus required maxLength={120} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Key
          <input
            required
            pattern="[A-Z][A-Z0-9]{1,9}"
            title="2 to 10 letters or digits, starting with a letter"
            maxLength={10}
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setOwnKey(e.target.value.toUpperCase() || null)}
          />
          <span className="meta">Tickets are numbered with it, such as {key || EXAMPLE}-1. It can't be changed later. Moving from Jira? Use the same key as there.</span>
        </label>
        <div className="access-mode" role="radiogroup" aria-label="Who can open it">
          <label className={`mode-card ${access === 'private' ? 'on' : ''}`}>
            <input type="radio" name="project-access" checked={access === 'private'} onChange={() => setAccess('private')} />
            <b>Private</b>
            <span className="meta">Only people you add can open it.</span>
          </label>
          <label className={`mode-card ${access === 'open' ? 'on' : ''}`}>
            <input type="radio" name="project-access" checked={access === 'open'} onChange={() => setAccess('open')} />
            <b>Open</b>
            <span className="meta">Everyone in the workspace can open it.</span>
          </label>
        </div>
        <div className="demo-offer">
          <span className="meta">Or look around first, in an online shop with tickets, test cases and a Wiki. You can delete it later.</span>
          <DemoProject api={api} me={me} taken={taken} onCreated={onCreated} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button disabled={busy}>Create project</button>
        </div>
      </form>
    </div>
  );
}
