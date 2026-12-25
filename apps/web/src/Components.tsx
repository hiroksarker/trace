import { tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, Component, Member } from './api';

interface Draft {
  name: string;
  description: string;
  leadId: string;
}

const draftOf = (c: Component): Draft => ({ name: c.name, description: c.description, leadId: c.lead_id ?? '' });

/**
 * Edits a project's components: the parts of the product its work is split into, like
 * Jira's. A lead gets the new items in a component that nobody was assigned.
 */
export function ComponentsEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [list, setList] = useState<Component[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // The component being removed, and where its items go ('' = nowhere).
  const [removing, setRemoving] = useState<{ id: string; moveTo: string } | null>(null);
  const [adding, setAdding] = useState<Draft>({ name: '', description: '', leadId: '' });
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const all = await api.components(projectKey);
    setList(all);
    setDrafts(Object.fromEntries(all.map((c) => [c.id, draftOf(c)])));
  }, [api, projectKey]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
    api.members().then(setMembers, () => setMembers([]));
  }, [load, api]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const done = await fn();
      await load();
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!list) return error ? <p className="error">{error}</p> : null;

  const changed = (c: Component) => {
    const d = drafts[c.id];
    return !!d && (d.name !== c.name || d.description !== c.description || d.leadId !== (c.lead_id ?? ''));
  };
  const edit = (id: string, p: Partial<Draft>) => setDrafts({ ...drafts, [id]: { ...drafts[id], ...p } });
  const leadPick = (value: string, onChange: (v: string) => void) => (
    <select value={value} aria-label="Lead" onChange={(e) => onChange(e.target.value)}>
      <option value="">No lead</option>
      {members.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name || m.email}
        </option>
      ))}
    </select>
  );

  return (
    <section className="tile wide components">
      <h3>Components</h3>
      <p className="meta">
        The parts of your product, such as Payments, Kiosk or Reports. An item can be in several. Filter the board by them, chart
        them on dashboards, and search with <span className="mono">component = Payments</span>. A lead gets new items in the
        component that nobody was assigned.
      </p>
      <div className="cmp-rows">
        {list.length === 0 && <p className="meta">No components yet. A Jira copy adds Jira's, or add your own below.</p>}
        {list.map((c) => {
          const d = drafts[c.id] ?? draftOf(c);
          const others = list.filter((o) => o.id !== c.id);
          return (
            <div key={c.id} className="cmp-row">
              <div className="cmp-main">
                <input className="cmp-name" value={d.name} maxLength={80} aria-label="Component name" onChange={(e) => edit(c.id, { name: e.target.value })} />
                <input
                  className="cmp-desc"
                  value={d.description}
                  maxLength={2000}
                  placeholder="What it covers"
                  aria-label="Description"
                  onChange={(e) => edit(c.id, { description: e.target.value })}
                />
                {leadPick(d.leadId, (v) => edit(c.id, { leadId: v }))}
                <span className="meta cmp-count" title={`${c.items} item(s), ${c.open} not done`}>
                  {c.open} open · {c.items} total
                </span>
                <span className="spacer" />
                {changed(c) && (
                  <>
                    <button className="link" disabled={busy} onClick={() => edit(c.id, draftOf(c))}>
                      Cancel
                    </button>
                    <button
                      className="primary"
                      disabled={busy || !d.name.trim()}
                      onClick={() =>
                        run(async () => {
                          await api.updateComponent(projectKey, c.id, { name: d.name, description: d.description, leadId: d.leadId || null });
                          return tr(`Saved ${d.name.trim()}.`);
                        })
                      }
                    >
                      Save
                    </button>
                  </>
                )}
                {!changed(c) && removing?.id !== c.id && (
                  <button className="link danger" disabled={busy} onClick={() => setRemoving({ id: c.id, moveTo: '' })}>
                    Remove
                  </button>
                )}
              </div>
              {removing?.id === c.id && (
                <div className="cmp-remove">
                  {c.items > 0 ? (
                    <>
                      Its {c.items} item(s){' '}
                      <select value={removing.moveTo} onChange={(e) => setRemoving({ id: c.id, moveTo: e.target.value })}>
                        <option value="">leave the component</option>
                        {others.map((o) => (
                          <option key={o.id} value={o.id}>
                            move to {o.name}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <span>No items are in it.</span>
                  )}
                  <span className="spacer" />
                  <button className="link" onClick={() => setRemoving(null)}>
                    Keep it
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const r = await api.removeComponent(projectKey, c.id, removing.moveTo || undefined);
                        setRemoving(null);
                        return tr(r.movedTo ? `Removed ${r.removed}; its ${r.items} item(s) are now in ${r.movedTo}.` : `Removed ${r.removed}.`);
                      })
                    }
                  >
                    Remove {c.name}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <form
        className="cmp-add"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const c = await api.addComponent(projectKey, {
              name: adding.name, description: adding.description || undefined, leadId: adding.leadId || null,
            });
            setAdding({ name: '', description: '', leadId: '' });
            return tr(`Added ${c.name}.`);
          });
        }}
      >
        <input value={adding.name} maxLength={80} placeholder="New component, such as Gift cards" aria-label="New component name" onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
        <input value={adding.description} maxLength={2000} placeholder="What it covers (optional)" aria-label="New component description" onChange={(e) => setAdding({ ...adding, description: e.target.value })} />
        {leadPick(adding.leadId, (v) => setAdding({ ...adding, leadId: v }))}
        <button className="primary" disabled={busy || !adding.name.trim()}>
          Add component
        </button>
      </form>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
