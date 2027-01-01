import { useState } from 'react';
import type { Api } from '../api';
import { freeKey } from './key';

/** Adds the demo shop, for someone who wants to look around before typing anything of their own. */
export function DemoProject({ api, me, taken, onCreated }: {
  api: Api;
  /** The member the demo's work is assigned to. */
  me: string;
  /** Keys of the projects this person can see. */
  taken: string[];
  onCreated: (key: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          const key = freeKey('DEMO', taken);
          let made = false;
          try {
            const { buildShop } = await import('../demo/shop.mjs');
            await buildShop({ call: api.demoCall, key, me, say: () => (made = true) });
            onCreated(key);
          } catch (e) {
            // Half a demo helps nobody, and the next try would need another key.
            if (made) await api.deleteProject(key, key).catch(() => {});
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {busy ? 'Adding the demo…' : 'Add a demo project'}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
