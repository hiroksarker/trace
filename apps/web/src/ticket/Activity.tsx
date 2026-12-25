import { locale, mark, tr } from '../i18n';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import type { AiText, TicketActivity, TicketComment, TicketHistory, TicketWork } from '../api';
import { Markdown } from '../Markdown';
import { Icon } from '../icons';
import { ago } from '../Notifications';
import { Avatar, Menu, personName, type TicketEnv } from './bits';
import { changedSince, dayText, duration, fullTime, sameWords, threads } from './format';
import { TextEditor } from './TextEditor';

/** The same list the server allows. */
const REACTIONS = ['👍', '❤️', '🎉', '😄', '👀', '✅', '🙏', '🚀', '😮', '😢'];
const TABS = [mark('All'), mark('Comments'), mark('History'), mark('Work log')] as const;
type Tab = (typeof TABS)[number];
/** Longer threads fold to their last replies, as in Jira. */
const SHOWN_REPLIES = 2;
const STATUS_TEMPLATE = '**Status update**\n\n- Done: \n- Next: \n- Blocked by: ';

/** `ai` is Claude's text the comment started from, to say afterwards whether it was kept. */
interface Draft { text: string; parentId?: string; n: number; ai?: AiText }

/** Jira's Activity: comments, history and work log, apart or together. */
export function Activity({ env, activity, onDirty }: { env: TicketEnv; activity: TicketActivity; onDirty: (what: string, dirty: boolean) => void }) {
  const { api, itemRef, run } = env;
  const [tab, setTab] = useState<Tab>(() => {
    const t = localStorage.getItem('trace.ticket.tab') as Tab;
    return TABS.includes(t) ? t : 'Comments';
  });
  const [newest, setNewest] = useState(localStorage.getItem('trace.ticket.order') !== 'oldest');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drafting, setDrafting] = useState('');
  const [summary, setSummary] = useState<AiText | null>(null);
  const [rated, setRated] = useState(false);
  const [error, setError] = useState('');
  const pick = (t: Tab) => (localStorage.setItem('trace.ticket.tab', t), setTab(t));
  const write = (text = '', parentId?: string, ai?: AiText) => setDraft({ text, parentId, n: Date.now(), ai });
  const close = () => (setDraft(null), onDirty('comment', false));

  // M starts a comment, unless the key is meant for something being typed in.
  const canComment = env.canComment;
  useEffect(() => {
    if (!canComment) return;
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.key.toLowerCase() !== 'm' || e.ctrlKey || e.metaKey || e.altKey || at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) return;
      if (document.querySelector('.modal-back, .palette-back')) return;
      e.preventDefault();
      setTab((t) => (t === 'All' || t === 'Comments' ? t : 'Comments'));
      setDraft((d) => d ?? { text: '', n: Date.now() });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [canComment]);

  /** Asks Claude for some text; what comes back is only a draft until the person saves it. */
  const assist = async (kind: 'reply' | 'status' | 'summary') => {
    setDrafting(kind);
    setError('');
    try {
      const answer = await api.assist(itemRef, kind);
      if (kind === 'summary') (setSummary(answer), setRated(false));
      else write(answer.text, undefined, answer);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDrafting('');
    }
  };

  const order = <T,>(oldestFirst: T[]) => (newest ? [...oldestFirst].reverse() : oldestFirst);
  const comments = threads(activity.comments);
  const said = activity.comments.filter((c) => !c.deleted).length;
  const composer = (parentId?: string) =>
    draft && draft.parentId === parentId && (
      <TextEditor
        key={draft.n}
        env={env}
        initial={draft.text}
        placeholder={parentId ? 'Write a reply. Type @ to mention someone' : 'Add a comment. Type @ to mention someone, / for lists and tables'}
        saveLabel={parentId ? 'Reply' : 'Comment'}
        note="Ctrl or ⌘ and S saves"
        onDirty={(d) => onDirty('comment', d || !!draft.text)}
        onCancel={() => (api.aiOutcome(draft.ai?.callId, 'not_used'), close())}
        onSave={async (md) => {
          if (!md) return false;
          const done = await run(() => api.addComment(itemRef, md, parentId));
          if (done && draft.ai) api.aiOutcome(draft.ai.callId, sameWords(draft.ai.text, md) ? 'used' : 'edited');
          if (done) close();
          return done;
        }}
      />
    );
  const thread = (t: (typeof comments)[number]) => (
    <Thread
      key={t.root.id}
      env={env}
      root={t.root}
      replies={t.replies}
      onReply={(c) => write(c.parent_id && c.author_id && c.author_id !== env.meId ? `@[${c.author.replace(/[[\]]/g, ' ')}](user:${c.author_id}) ` : '', t.root.id)}
      onDirty={onDirty}
      composer={composer(t.root.id)}
    />
  );

  const all: { at: string; node: ReactNode }[] =
    tab !== 'All' ? [] : [
      ...comments.map((t) => ({ at: t.root.created_at, node: thread(t) })),
      ...activity.history.map((h, i) => ({ at: h.at, node: <HistoryRow key={`h${i}-${h.at}`} env={env} h={h} later={activity.history.slice(0, i)} /> })),
      ...activity.worklogs.map((w) => ({ at: w.created_at, node: <WorkRow key={w.id} env={env} w={w} /> })),
    ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <section className="tk-activity" aria-label="Activity">
      <h3>Activity</h3>
      <div className="tk-activity-bar">
        <div className="tk-tabs" role="tablist" aria-label="Activity">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => pick(t)}>
              {tr(t)}{t === 'Comments' && said > 0 && <span className="tk-count">{said}</span>}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {env.aiReady && said > 1 && (tab === 'All' || tab === 'Comments') && (
          <button className="ghost" disabled={!!drafting} onClick={() => void assist('summary')}>
            <Icon name="sparkle" /> {drafting === 'summary' ? 'Reading…' : 'Summarise comments'}
          </button>
        )}
        <button className="ghost" title="Change the order" onClick={() => (localStorage.setItem('trace.ticket.order', newest ? 'oldest' : 'newest'), setNewest(!newest))}>
          <Icon name={newest ? 'down' : 'up'} /> {newest ? 'Newest first' : 'Oldest first'}
        </button>
      </div>

      {summary && (
        <div className="tk-ai" role="status">
          <div className="tk-ai-head"><Icon name="sparkle" /> <b>Summary of the comments</b><span className="spacer" /><button className="ghost icon-only" aria-label="Close the summary" onClick={() => setSummary(null)}><Icon name="close" /></button></div>
          <Markdown source={summary.text} hooks={env.hooks} />
          <div className="tk-ai-foot">
            <span className="meta">Written by Claude from this ticket's comments. Check it before you rely on it.</span>
            {summary.callId && (rated ? (
              <span className="meta">Thanks, noted.</span>
            ) : (
              <span className="tk-ai-rate">
                <button className="ghost" onClick={() => (api.aiOutcome(summary.callId, 'used'), setRated(true))}>Useful</button>
                <button className="ghost" onClick={() => (api.aiOutcome(summary.callId, 'not_used'), setRated(true))}>Not useful</button>
              </span>
            ))}
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      {canComment && (tab === 'All' || tab === 'Comments') && (
        <div className="tk-compose">
          <Avatar name={env.members.find((m) => m.id === env.meId)?.name || tr('Me')} size={32} />
          <div className="tk-compose-main">
            {composer() || (
              <>
                <button className="tk-compose-open" onClick={() => write()}>Add a comment…</button>
                <div className="tk-chips">
                  {env.aiReady && <button disabled={!!drafting} onClick={() => void assist('reply')}><Icon name="sparkle" /> {drafting === 'reply' ? 'Writing…' : 'Suggest a reply…'}</button>}
                  <button disabled={!!drafting} onClick={() => (env.aiReady ? void assist('status') : write(STATUS_TEMPLATE))}>
                    {env.aiReady && <Icon name="sparkle" />} {drafting === 'status' ? 'Writing…' : 'Status update…'}
                  </button>
                  <button onClick={() => write('Thanks! ')}>Thanks…</button>
                </div>
                <p className="meta tk-tip"><b>Tip:</b> press <kbd>M</kbd> to comment</p>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'Comments' && (comments.length ? order(comments).map(thread) : <p className="meta">No comments yet.</p>)}
      {tab === 'History' && (activity.history.length ? (newest ? activity.history : [...activity.history].reverse()).map((h, i) => <HistoryRow key={h.id ?? `${i}-${h.at}`} env={env} h={h} later={activity.history.slice(0, activity.history.indexOf(h))} />) : <p className="meta">Nothing has changed yet.</p>)}
      {tab === 'Work log' && (
        <>
          {env.canEdit && <WorkForm env={env} />}
          {activity.worklogs.length ? (newest ? activity.worklogs : [...activity.worklogs].reverse()).map((w) => <WorkRow key={w.id} env={env} w={w} />) : <p className="meta">No work logged yet.</p>}
        </>
      )}
      {tab === 'All' && order(all).map((x) => x.node)}
    </section>
  );
}

const When = ({ at }: { at: string }) => <time className="meta" dateTime={at} title={fullTime(at)}>{ago(at)}</time>;

function Thread({ env, root, replies, onReply, onDirty, composer }: {
  env: TicketEnv; root: TicketComment; replies: TicketComment[]; onReply: (c: TicketComment) => void;
  onDirty: (what: string, dirty: boolean) => void; composer: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const hidden = all || replies.length <= SHOWN_REPLIES + 1 ? 0 : replies.length - SHOWN_REPLIES;
  return (
    <div className="tk-thread">
      <Comment env={env} c={root} onReply={onReply} onDirty={onDirty} />
      {(replies.length > 0 || composer) && (
        <div className="tk-replies">
          {hidden > 0 && <button className="link" onClick={() => setAll(true)}>Show {hidden} more replies</button>}
          {replies.slice(hidden).map((r) => <Comment key={r.id} env={env} c={r} onReply={onReply} onDirty={onDirty} />)}
          {composer}
        </div>
      )}
    </div>
  );
}

function Comment({ env, c, onReply, onDirty }: { env: TicketEnv; c: TicketComment; onReply: (c: TicketComment) => void; onDirty: (what: string, dirty: boolean) => void }) {
  const { api, itemRef, run } = env;
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mine = c.author_id === env.meId;
  if (c.deleted) return <div className="tk-comment gone"><Avatar name={null} size={32} /><p className="meta">This comment was removed.</p></div>;
  const react = (emoji: string, on: boolean) => void run(() => api.react(itemRef, c.id, emoji, on));
  const stop = () => (setEditing(false), onDirty(`edit ${c.id}`, false));
  return (
    <article className="tk-comment" id={`comment-${c.id}`} aria-label={`Comment by ${personName(c.author)}`}>
      <Avatar name={c.author} size={32} />
      <div className="tk-comment-main">
        <div className="tk-comment-head">
          <b>{personName(c.author)}</b> <When at={c.created_at} />
          {c.edited_at && <span className="meta" title={fullTime(c.edited_at)}>Edited</span>}
        </div>
        {editing ? (
          <TextEditor
            env={env}
            initial={c.body}
            placeholder="Your comment"
            saveLabel="Save"
            onDirty={(d) => onDirty(`edit ${c.id}`, d)}
            onCancel={stop}
            onSave={async (md) => {
              if (!md) return false;
              const done = await run(() => api.editComment(itemRef, c.id, md));
              if (done) stop();
              return done;
            }}
          />
        ) : (
          <Markdown source={c.body} hooks={env.hooks} />
        )}
        {!editing && (
          <div className="tk-comment-foot">
            {c.reactions.map((r) => (
              <button key={r.emoji} className={`tk-reaction${r.mine ? ' mine' : ''}`} aria-pressed={r.mine} disabled={!env.canComment} title={r.people.join(', ')} onClick={() => react(r.emoji, !r.mine)}>
                {r.emoji} {r.people.length}
              </button>
            ))}
            {env.canComment && (
              <>
                <button className="link" onClick={() => onReply(c)}>Reply</button>
                {!c.reactions.some((r) => r.emoji === '👍') && <button className="ghost icon-only tk-like" title="Like" aria-label="Like" onClick={() => react('👍', true)}>👍</button>}
                <Menu label="Add a reaction" text="☺">
                  {(close) => (
                    <div className="tk-emoji">
                      {REACTIONS.map((e) => (
                        <button key={e} aria-label={`React with ${e}`} onClick={() => (close(), react(e, !c.reactions.find((r) => r.emoji === e)?.mine))}>{e}</button>
                      ))}
                    </div>
                  )}
                </Menu>
                {mine && <button className="ghost icon-only" title="Edit" aria-label="Edit this comment" onClick={() => setEditing(true)}><Icon name="edit" /></button>}
                {(mine || env.canAdmin) && (
                  <Menu label="More for this comment" icon="more">
                    {(close) => <button onClick={() => (close(), setRemoving(true))}><Icon name="trash" /> Delete</button>}
                  </Menu>
                )}
              </>
            )}
          </div>
        )}
        {removing && (
          <div className="tk-confirm" role="alertdialog" aria-label="Delete this comment?">
            <span>Delete this comment? This can't be undone.</span>
            <button className="danger" disabled={env.busy} onClick={() => void run(() => api.removeComment(itemRef, c.id)).then(() => setRemoving(false))}>Delete</button>
            <button className="ghost" onClick={() => setRemoving(false)}>Keep it</button>
          </div>
        )}
      </div>
    </article>
  );
}

function Value({ kind, value }: { kind: TicketHistory['changes'][number]['kind']; value: string | null }) {
  if (!value) return <span className="meta">None</span>;
  if (kind === 'status') return <span className="tk-lozenge">{value}</span>;
  if (kind === 'person') return <span className="tk-person"><Avatar name={value} size={20} /> {value}</span>;
  return <span className="tk-value">{value}</span>;
}

/** `later` is what changed after this, to say when undoing would also take back something newer. */
function HistoryRow({ env, h, later }: { env: TicketEnv; h: TicketHistory; later: TicketHistory[] }) {
  const [asking, setAsking] = useState(false);
  const newer = changedSince(h, later);
  const canUndo = h.undoable && h.id && env.canEdit;
  const undo = () => void env.run(() => env.api.undoChange(env.itemRef, h.id!)).then(() => setAsking(false));
  return (
    <div className="tk-history">
      <Avatar name={h.actor} size={32} />
      <div>
        <div>
          <b>{personName(h.actor)}</b> {h.text ?? (h.changes.length === 1 ? <>changed the <b>{h.changes[0].field}</b></> : 'made changes')} <When at={h.at} />
          {canUndo && !asking && (
            <button className="link tk-undo" disabled={env.busy} title="Set this back to what it was before" onClick={() => (newer.length ? setAsking(true) : undo())}>Undo</button>
          )}
        </div>
        {h.changes.map((c) => (
          <div key={c.field} className="tk-change">
            {(h.changes.length > 1 || h.text) && <span className="meta">{c.field}</span>}
            <Value kind={c.kind} value={c.from} /> <span className="meta" aria-label="to">→</span> <Value kind={c.kind} value={c.to} />
          </div>
        ))}
        {h.note && <blockquote>{h.note}</blockquote>}
        {asking && (
          <div className="tk-confirm" role="alertdialog" aria-label="Undo this change?">
            <span>{new Intl.ListFormat(locale ?? 'en').format(newer)} changed again after this. Set {h.changes.length > 1 ? 'everything here' : 'it'} back anyway?</span>
            <button className="primary" disabled={env.busy} onClick={undo}>Set back</button>
            <button className="ghost" onClick={() => setAsking(false)}>Leave it</button>
          </div>
        )}
      </div>
    </div>
  );
}

function WorkForm({ env }: { env: TicketEnv }) {
  const [time, setTime] = useState('');
  const [day, setDay] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [note, setNote] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await env.run(() => env.api.logWork(env.itemRef, { time: time.trim(), workedOn: day || undefined, note: note.trim() || undefined }))) (setTime(''), setNote(''));
  };
  return (
    <form className="tk-work-form" onSubmit={save}>
      <label>Time spent<input value={time} placeholder="2h 30m" maxLength={40} onChange={(e) => setTime(e.target.value)} /></label>
      <label>Day<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <label className="grow">What you did<input value={note} maxLength={2000} placeholder="Optional" onChange={(e) => setNote(e.target.value)} /></label>
      <button className="primary" disabled={env.busy || !time.trim()}>Log work</button>
    </form>
  );
}

function WorkRow({ env, w }: { env: TicketEnv; w: TicketWork }) {
  return (
    <div className="tk-history">
      <Avatar name={w.author} size={32} />
      <div>
        <div><b>{personName(w.author)}</b> logged <b>{duration(w.minutes)}</b> for {dayText(w.worked_on)} <When at={w.created_at} /></div>
        {w.note && <Markdown source={w.note} hooks={env.hooks} />}
      </div>
      {(w.author_id === env.meId || env.canAdmin) && env.canEdit && (
        <button className="ghost icon-only" title="Remove this work log" aria-label={`Remove ${duration(w.minutes)} logged by ${personName(w.author)}`} disabled={env.busy} onClick={() => void env.run(() => env.api.removeWork(env.itemRef, w.id))}><Icon name="trash" /></button>
      )}
    </div>
  );
}
