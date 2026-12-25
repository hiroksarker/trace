import { tr } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { TicketFile } from '../api';
import { fileSize } from '../Docs';
import { Icon } from '../icons';
import { ago } from '../Notifications';
import { downloadFile, personName, Section, type TicketEnv } from './bits';
import { FILE_TABS, fileTab, fullTime } from './format';

/** Pictures larger than this show an icon in the list, so opening a ticket stays quick. */
const THUMB_MAX = 5 * 1024 * 1024;

/** Jira's Attachments: files by kind, added with + or dropped on the ticket. */
export function Attachments({ env, files, uploading, onAdd }: { env: TicketEnv; files: TicketFile[]; uploading: number; onAdd: () => void }) {
  const [tab, setTab] = useState<(typeof FILE_TABS)[number]>('All');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  if (!files.length && !uploading) return null;
  const count = (t: string) => (t === 'All' ? files.length : files.filter((f) => fileTab(f) === t).length);
  const shown = files.filter((f) => tab === 'All' || fileTab(f) === tab);
  const open = async (f: TicketFile) => {
    setError('');
    try {
      // Pictures and videos open in a new tab; the tab is asked for first, while the browser still counts it as the click.
      if (/^(image|video)\//.test(f.mime) && f.mime !== 'image/svg+xml') {
        const page = window.open('', '_blank');
        const url = await env.api.ticketFile(env.itemRef, f.id);
        if (page) page.location.href = url;
      } else await downloadFile(env.api, env.itemRef, f.id, f.file_name);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Section
      id="attachments"
      title="Attachments"
      count={files.length}
      actions={env.canEdit && <button className="ghost icon-only" aria-label="Add a file" title="Add a file" onClick={onAdd}><Icon name="plus" /></button>}
    >
      <div className="tk-tabs small" role="tablist" aria-label="Kind of file">
        {FILE_TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} disabled={!count(t) && t !== 'All'} onClick={() => setTab(t)}>{tr(t)}{count(t) > 0 && <span className="tk-count">{count(t)}</span>}</button>
        ))}
      </div>
      <table className="tk-table">
        <thead><tr><th>Name</th><th>Date added</th><th>Size</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {shown.map((f) => (
            <tr key={f.id}>
              <td>
                <button className="link tk-file" onClick={() => void open(f)}><Thumb env={env} f={f} /><span>{f.file_name}</span></button>
              </td>
              <td className="meta" title={`${fullTime(f.created_at)}, by ${personName(f.author)}`}>{ago(f.created_at)}</td>
              <td className="meta">{fileSize(f.size)}</td>
              <td className="tk-file-acts">
                {removing === f.id ? (
                  <>
                    <button className="danger" disabled={env.busy} onClick={() => void env.run(() => env.api.removeAttachment(env.itemRef, f.id)).then(() => setRemoving(''))}>Delete</button>
                    <button className="ghost" onClick={() => setRemoving('')}>Keep</button>
                  </>
                ) : (
                  <>
                    <button className="ghost icon-only" title="Download" aria-label={`Download ${f.file_name}`} onClick={() => void downloadFile(env.api, env.itemRef, f.id, f.file_name).catch((e) => setError(e.message))}><Icon name="download" /></button>
                    {env.canEdit && (f.author_id === env.meId || env.canAdmin) && (
                      <button className="ghost icon-only" title="Delete" aria-label={`Delete ${f.file_name}`} onClick={() => setRemoving(f.id)}><Icon name="trash" /></button>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {uploading > 0 && <p className="meta" role="status">Uploading {uploading === 1 ? 'a file' : `${uploading} files`}…</p>}
      {error && <p className="error">{error}</p>}
    </Section>
  );
}

function Thumb({ env, f }: { env: TicketEnv; f: TicketFile }) {
  const { api, itemRef } = env;
  const picture = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(f.mime) && f.size <= THUMB_MAX;
  const [url, setUrl] = useState('');
  const made = useRef('');
  useEffect(() => {
    if (!picture) return;
    let gone = false;
    api.ticketFile(itemRef, f.id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made.current = u))), () => undefined);
    return () => {
      gone = true;
      if (made.current) URL.revokeObjectURL(made.current);
      made.current = '';
    };
  }, [api, itemRef, f.id, picture]);
  return <span className="tk-thumb">{url ? <img src={url} alt="" /> : <Icon name={picture ? 'eye' : 'doc'} />}</span>;
}
