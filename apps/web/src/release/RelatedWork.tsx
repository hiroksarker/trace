import { mark, tr } from '../i18n';
import { useState } from 'react';
import type { Api, ReleaseLink, StatusCategory } from '../api';
import { Icon } from '../icons';
import { Menu, Section } from '../ticket/bits';
import { CATEGORIES } from './WorkItems';

const KINDS = [mark('Designs'), mark('Release notes'), mark('Documentation'), mark('Testing'), mark('Analytics'), mark('Marketing'), mark('Other')];

/** What the release needs besides tickets: designs, notes, dashboards, each with how far it is. */
export function RelatedWork({ api, releaseId, links, canManage, busy, run }: {
  api: Api; releaseId: string; links: ReleaseLink[]; canManage: boolean; busy: boolean; run: (fn: () => Promise<unknown>) => Promise<boolean>;
}) {
  /** "new", or the id of the link being edited. */
  const [form, setForm] = useState<string | null>(null);
  const add = (
    <button className="ghost icon-only" aria-label="Add related work" title="Add related work" onClick={() => setForm('new')}><Icon name="plus" /></button>
  );
  const save = (body: { url: string; title: string; category: string }) =>
    run(() => (form === 'new' ? api.addReleaseLink(releaseId, body) : api.updateReleaseLink(releaseId, form!, body))).then((ok) => ok && setForm(null));
  const close = () => setForm(null);
  return (
    <Section id="rp-related" title="Related work" count={links.length} actions={canManage && add}>
      {!links.length && form !== 'new' && (
        <div className="rp-related-empty">
          <span className="rp-art" aria-hidden="true"><Icon name="doc" /></span>
          <div>
            <b>Start adding some related work</b>
            <p className="meta">Add the work that's needed to get ready for your release like designs, release notes, analytics dashboards, and more.</p>
          </div>
          {canManage && <button onClick={() => setForm('new')}>Add related work</button>}
        </div>
      )}
      {links.length > 0 && (
        <ul className="rp-links">
          {links.map((l) => form === l.id ? (
            <li key={l.id}><LinkForm link={l} busy={busy} onSave={save} onCancel={close} /></li>
          ) : (
            <li key={l.id}>
              <a href={l.url} target="_blank" rel="noreferrer" title={l.url}>{l.title}</a>
              <span className="label">{l.category}</span>
              <select
                className={`rp-state ${l.status}`} aria-label={`Status of ${l.title}`} value={l.status} disabled={!canManage || busy}
                onChange={(e) => void run(() => api.updateReleaseLink(releaseId, l.id, { status: e.target.value as StatusCategory }))}
              >
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              {canManage && (
                <Menu label={`Actions for ${l.title}`} icon="more" right>
                  {(shut) => (
                    <>
                      <button onClick={() => (shut(), setForm(l.id))}>Edit</button>
                      <button onClick={() => (shut(), void run(() => api.removeReleaseLink(releaseId, l.id)))}>Remove</button>
                    </>
                  )}
                </Menu>
              )}
            </li>
          ))}
        </ul>
      )}
      {form === 'new' && <LinkForm busy={busy} onSave={save} onCancel={close} />}
    </Section>
  );
}

function LinkForm({ link, busy, onSave, onCancel }: {
  link?: ReleaseLink; busy: boolean; onSave: (body: { url: string; title: string; category: string }) => void; onCancel: () => void;
}) {
  const [url, setUrl] = useState(link?.url ?? '');
  const [title, setTitle] = useState(link?.title ?? '');
  const [category, setCategory] = useState(link?.category ?? KINDS[0]);
  return (
    <form className="rp-link-form" onSubmit={(e) => (e.preventDefault(), onSave({ url: url.trim(), title: title.trim(), category }))}>
      <label>Link<input autoFocus required value={url} maxLength={2000} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></label>
      <label>Title<input value={title} required={!!link} maxLength={200} placeholder="Checkout designs" onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{tr(k)}</option>)}</select></label>
      <div className="rp-buttons">
        <button className="primary" disabled={busy || !url.trim()}>{link ? 'Save' : 'Add'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
