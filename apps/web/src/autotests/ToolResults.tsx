import { useState } from 'react';
import type { Api } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf } from './shared';
import { TEST_TOOLS, ciSettings, uploadCommand, type ToolWay } from './testTools';

/** Something to paste, with a button that copies it. */
function Paste({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  return (
    <>
      <div className="auto-command">
        <pre>{text}</pre>
        <button aria-label={label} onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), () => setRefused(true))}>
          <Icon name={copied ? 'check' : 'copy'} /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {refused && <p className="error">The browser did not allow copying. Select the text and copy it.</p>}
    </>
  );
}

/** The steps that send the results of tests a team already has, in the tool they already use, to this project. */
export function ToolResults({ api, projectKey, canRun, onView }: { api: Api; projectKey: string; canRun: boolean; onView: (view: string) => void }) {
  const [toolId, setToolId] = useState(TEST_TOOLS[0].id);
  const [wayName, setWayName] = useState('');
  const [settings, setSettings] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tool = TEST_TOOLS.find((t) => t.id === toolId) ?? TEST_TOOLS[0];
  const way: ToolWay = tool.ways.find((w) => w.name === wayName) ?? tool.ways[0];
  return (
    <div className="tm-page autotests tool-results">
      <section className="tile">
        <div className="auto-head">
          <div>
            <h3>Which tool runs your tests?</h3>
            <span className="meta">Keep your tests and your tool as they are. After each run, one command sends the results here: every test becomes a test case, and every run a test run.</span>
          </div>
        </div>
        <div className="tool-pick" role="radiogroup" aria-label={tr('Test tool')}>
          {TEST_TOOLS.map((t) => (
            <button key={t.id} role="radio" aria-checked={t.id === tool.id} className={t.id === tool.id ? 'on' : ''} onClick={() => (setToolId(t.id), setWayName(''))}>
              {t.name}
            </button>
          ))}
        </div>
      </section>

      <section className="tile tool-steps" aria-label={tool.name}>
        <div className="auto-head">
          <div>
            <h3>{tool.name}</h3>
            <span className="meta">{tool.about}</span>
          </div>
        </div>
        {tool.ways.length > 1 && (
          <div className="tool-ways" role="radiogroup" aria-label={tr('What runs your tests')}>
            {tool.ways.map((w) => (
              <label key={w.name} className={w === way ? 'on' : ''}>
                <input type="radio" name="tool-way" checked={w === way} onChange={() => setWayName(w.name)} /> {w.name}
              </label>
            ))}
          </div>
        )}
        <ol>
          {way.steps.map((s) => (
            <li key={s.code}>
              <p>{s.do}{s.file && <> <span className="meta">In <code>{s.file}</code>:</span></>}</p>
              <Paste text={s.code} label={tr('Copy this step')} />
            </li>
          ))}
          <li>
            <p>Send the results to Trace. <span className="meta">In CI, do this also when tests failed: those are the results you want to see.</span></p>
            <Paste text={uploadCommand(projectKey, way)} label={tr('Copy the upload command')} />
          </li>
        </ol>
        <p className="meta">{way.checked ? tr(`Checked with ${way.checked}.`) : 'From the tool’s documentation. Not run by us yet.'}</p>
        {tool.know.length > 0 && (
          <>
            <h4>Good to know</h4>
            <ul className="tool-know">{tool.know.map((k) => <li key={k}>{k}</li>)}</ul>
          </>
        )}
      </section>

      <section className="tile auto-connect">
        <div className="auto-head">
          <div>
            <h3>The trace command</h3>
            <span className="meta">One file with nothing else to install. It needs to know where Trace is and who is sending. In a terminal, <code>trace tools {tool.id}</code> shows these steps again.</span>
          </div>
        </div>
        {settings ? (
          <>
            <p className="auto-connect-how">Keep these three as secrets in your CI, or paste them with <code>export</code> in front in a terminal:</p>
            <Paste text={settings} label={tr('Copy the settings')} />
            <p className="meta">The token sends results as you, and can do what you can in this workspace. It is shown only now. End it under your account’s tokens.</p>
            <p className="meta">Results go to port 3001 of the computer Trace runs on. If your Trace takes them at another address, add <code>TRACE_INGEST_URL</code>.</p>
          </>
        ) : canRun ? (
          <div>
            <button
              className="primary" disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  setSettings(ciSettings(await api.resultsToken(), location.origin));
                } catch (e) {
                  setError(errorOf(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Making it…' : 'Make a token for CI'}
            </button>
          </div>
        ) : <p className="meta">Sending results needs a project role that may record test results. Ask an admin of the project.</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="tile">
        <h3>What Trace does with the results</h3>
        <ul className="tool-know">
          <li>A test it has not seen becomes a test case, tagged <b>automated</b>. The next run finds it again by its file or class and its name.</li>
          <li>A tool that writes a file for each spec, class or worker still makes one run: give the folder, or a pattern in quotes.</li>
          <li>A test that names a ticket, such as <b>{projectKey}-12 pays by card</b>, shows on that ticket. One that names a test case, such as <b>{projectKey}-TC-4</b>, sends its result there.</li>
          <li>In GitHub Actions, GitLab, Bitbucket, CircleCI and Jenkins, the run gets its name and commit by itself.</li>
        </ul>
        <p className="meta">Are your tests in a git project on your computer? <button className="link" onClick={() => onView('codetests')}>Tests in your code</button> runs Playwright, Vitest and Jest there, with live screens.</p>
      </section>
    </div>
  );
}
