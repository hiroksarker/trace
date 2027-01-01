import { useState } from 'react';
import type { Api } from '../api';

/** Deletes the project for good, once its key is typed. */
export function DeleteProject({ api, projectKey }: { api: Api; projectKey: string }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sure = typed.trim().toUpperCase() === projectKey;
  return (
    <section className="tile wide">
      <h3>Delete this project</h3>
      <p className="meta">
        Its tickets, test cases, runs, Wiki pages and files are deleted for everyone. This can't be undone: only a backup of the
        whole server has them after.
      </p>
      <form
        className="app-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!sure) return;
          setBusy(true);
          setError('');
          try {
            await api.deleteProject(projectKey, typed);
            localStorage.removeItem('trace.project');
            // Every list and open page may name the project, so start afresh.
            location.assign('/');
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          Type {projectKey} to delete it
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="app-actions"><button className="danger" disabled={busy || !sure}>Delete project</button></div>
      </form>
    </section>
  );
}
