import { useRef, useState } from 'react';
import type { Api } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { runnerCommand, type RunnerKey, type RunnerPlace } from './runnerCommand';
import { errorOf } from './shared';

/** Makes the token and the command that start a runner, and says when it is there. `local`: one that gets a folder with git projects. */
export function ConnectRunner({ api, awake, local, onClose }: { api: Api; awake: string[]; local?: boolean; onClose?: () => void }) {
  const [place, setPlace] = useState<RunnerPlace>('computer');
  const [folder, setFolder] = useState('~/code');
  const [watch, setWatch] = useState(false);
  const [key, setKey] = useState<RunnerKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  // Those that were there before don't count.
  const before = useRef(new Set(awake));
  const come = awake.find((n) => !before.current.has(n)) ?? null;
  const command = key && runnerCommand(place, key, location.origin, watch, local ? folder.trim() : '');
  const choose = (p: RunnerPlace) => (setPlace(p), setCopied(false));
  return (
    <section className="tile auto-connect" aria-label={tr('Connect a runner')}>
      <div className="auto-head">
        <div>
          <h3>{local ? 'Connect your computer' : 'Connect a runner'}</h3>
          <span className="meta">{local ? 'A runner on your computer finds your git projects and runs their tests there. It needs Node 22 and Chrome.' : 'The runner opens the browser and follows your tests. Where should it run?'}</span>
        </div>
        {onClose && <button className="link" onClick={onClose}>{come ? 'Done' : 'Close'}</button>}
      </div>
      {local ? (
        <label className="auto-folder">
          Folder with your git projects
          <input value={folder} placeholder="~/code" onChange={(e) => (setFolder(e.target.value), setCopied(false))} />
          <span className="meta">The runner looks only in this folder. It can be one project, or a folder with many.</span>
        </label>
      ) : <div className="auto-places">
        <label className={place === 'computer' ? 'on' : ''}>
          <input type="radio" name="runner-place" checked={place === 'computer'} onChange={() => choose('computer')} />
          <span><b>On this computer</b><span className="meta">Uses your Chrome, and reaches apps at localhost. Needs Node 22.</span></span>
        </label>
        <label className={place === 'docker' ? 'on' : ''}>
          <input type="radio" name="runner-place" checked={place === 'docker'} onChange={() => choose('docker')} />
          <span><b>In Docker, next to Trace</b><span className="meta">Keeps running in the background. An app on the same computer is at host.docker.internal, not localhost.</span></span>
        </label>
      </div>}
      {place === 'computer' && (
        <label className="check-line"><input type="checkbox" checked={watch} onChange={(e) => (setWatch(e.target.checked), setCopied(false))} /> Show the browser window while tests run</label>
      )}
      {!command ? (
        <div>
          <button
            className="primary" disabled={busy || (local && !folder.trim())}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                setKey(await api.runnerToken());
              } catch (e) {
                setError(errorOf(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Making it…' : 'Make the command'}
          </button>
        </div>
      ) : (
        <>
          <p className="auto-connect-how">Open a terminal in the folder where Trace is installed, and paste this:</p>
          <div className="auto-command">
            <pre>{command}</pre>
            <button onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true), () => setError(tr('The browser did not allow copying. Select the command and copy it.')))}>
              <Icon name={copied ? 'check' : 'copy'} /> {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="meta">It holds a token that runs tests as you, shown only now. Don’t share it.</p>
          <p className={`auto-connect-state ${come ? 'on' : ''}`} role="status">
            {come ? <><Icon name="check" /> {tr(`${come} is connected and ready`)}</> : <><span className="auto-spin" /> Waiting for the runner to say hello</>}
          </p>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
