import { locale, tr } from './i18n';
import type { MqttClient } from 'mqtt';
import { useCallback, useEffect, useState } from 'react';
import type { Api, Me, Notice, NoticeSettings } from './api';
import { Icon } from './icons';

/** The browser's time zone, such as Asia/Dhaka, so due dates turn overdue at the person's own midnight. */
const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
};

/**
 * The unread count for the bell. The inbox on the server is the record, so this reads it when the
 * page opens, every minute, whenever the tab comes back into view, and at once when a live push
 * arrives. A push that is missed (offline, broker down) only means the count catches up later.
 */
export function useNotifications(api: Api, me: Me | null, workspace: string, token: string) {
  const [unread, setUnread] = useState(0);
  // Goes up on each live push, so an open list can reload.
  const [pushes, setPushes] = useState(0);
  const refresh = useCallback(() => {
    if (!workspace) return;
    api.unreadNotifications().then((r) => setUnread(r.unread), () => {});
  }, [api, workspace]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 60_000);
    const back = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [refresh]);

  // Tell the server this browser's time zone, once per workspace, when it differs.
  useEffect(() => {
    if (!workspace || !me) return;
    const zone = browserZone();
    if (!zone) return;
    api.notificationSettings().then((s) => {
      if (s.timeZone !== zone) api.setNotificationSettings({ timeZone: zone }).catch(() => {});
    }, () => {});
  }, [api, me, workspace]);

  const userId = me?.workspaces.find((w) => w.id === workspace)?.user_id;
  useEffect(() => {
    if (!me || !workspace || !userId) return;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/mqtt`;
    let client: MqttClient | undefined;
    let gone = false;
    // Fetched after the page, which works without it; the minute's refresh covers a failure.
    void import('mqtt').then(({ default: mqtt }) => {
      if (gone) return;
      const c = mqtt.connect(url, { timerVariant: 'native', reconnectPeriod: 5000, username: me.account.email, password: token });
      client = c;
      c.on('connect', () => {
        c.subscribe(`trace/${workspace}/users/${userId}/notifications`, { qos: 1 });
        refresh(); // catch up on anything that came while disconnected
      });
      c.on('message', () => {
        refresh();
        setPushes((n) => n + 1);
      });
      c.on('error', () => {});
    }, () => {});
    return () => {
      gone = true;
      client?.end(true);
    };
  }, [me, workspace, userId, token, refresh]);

  return { unread, setUnread, refresh, pushes };
}

export type NotificationsState = ReturnType<typeof useNotifications>;

const KIND_ICON: Record<string, string> = {
  assigned: 'user', unassigned: 'user', qa: 'check', reported: 'edit', defect: 'bug', overdue: 'clock', updated: 'bolt',
  commented: 'chat', replied: 'chat', mentioned: 'chat',
  approval: 'check', approved: 'check', declined: 'close',
};

/** "just now", "5m", "3h", "yesterday", "Dec 14". */
export function ago(at: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (s < 60) return tr('just now');
  if (s < 3600) return tr(`${Math.floor(s / 60)}m ago`);
  if (s < 86_400) return tr(`${Math.floor(s / 3600)}h ago`);
  if (s < 2 * 86_400) return 'yesterday';
  const d = new Date(at);
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

function Row({ n, onOpen, onToggle }: { n: Notice; onOpen: (n: Notice) => void; onToggle?: (n: Notice) => void }) {
  return (
    <li className={`nt-row${n.read ? '' : ' unread'} kind-${n.kind}`}>
      <button className="nt-open" onClick={() => onOpen(n)} title={n.ref ? `Open ${n.ref}` : n.releaseId ? 'Open the release' : undefined}>
        <span className="nt-icon"><Icon name={KIND_ICON[n.kind] ?? 'bolt'} /></span>
        <span className="nt-text">
          <span className="nt-title">{n.title}</span>
          <span className="meta nt-meta">
            {ago(n.at)}
            {n.email === 'pending' && <span className="nt-mail" title={n.emailError ?? 'Sending'}> · email retrying</span>}
            {n.email === 'failed' && <span className="nt-mail bad" title={n.emailError ?? ''}> · email failed</span>}
            {n.email === 'sent' && <span className="nt-mail"> · emailed</span>}
          </span>
        </span>
      </button>
      {onToggle ? (
        <button
          className="nt-dot-button"
          title={n.read ? 'Mark as unread' : 'Mark as read'}
          aria-label={n.read ? `Mark "${n.title}" as unread` : `Mark "${n.title}" as read`}
          onClick={() => onToggle(n)}
        >
          <span className="nt-dot" />
        </button>
      ) : (
        !n.read && <span className="nt-dot" aria-label="Unread" />
      )}
    </li>
  );
}

/** The bell in the top bar, with the newest notifications in a panel under it, as in Jira. */
export function NotificationBell({
  api, notes, onOpenItem, onOpenRelease, onSeeAll,
}: {
  api: Api;
  notes: NotificationsState;
  onOpenItem: (ref: string) => void;
  onOpenRelease: (id: string) => void;
  onSeeAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(localStorage.getItem('trace.notices.unread') === 'true');
  const [list, setList] = useState<Notice[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.notifications({ unread: onlyUnread, limit: 20 }).then((r) => {
      setList(r.notifications);
      notes.setUnread(r.unread);
      setError('');
    }, (e) => setError((e as Error).message));
  }, [api, onlyUnread]);

  useEffect(() => {
    if (open) load();
  }, [open, load, notes.pushes]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const away = (e: MouseEvent) => !(e.target as HTMLElement).closest('.nt-bell') && setOpen(false);
    document.addEventListener('keydown', esc);
    document.addEventListener('mousedown', away);
    return () => {
      document.removeEventListener('keydown', esc);
      document.removeEventListener('mousedown', away);
    };
  }, [open]);

  const openOne = (n: Notice) => {
    if (!n.read) {
      setList((l) => l && l.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      api.readNotification(n.id).then((r) => notes.setUnread(r.unread), () => {});
    }
    if (n.ref) {
      setOpen(false);
      onOpenItem(n.ref);
    } else if (n.releaseId) {
      setOpen(false);
      onOpenRelease(n.releaseId);
    }
  };
  const readAll = () => {
    setList((l) => l && (onlyUnread ? [] : l.map((x) => ({ ...x, read: true }))));
    api.readAllNotifications().then((r) => notes.setUnread(r.unread), (e) => setError((e as Error).message));
  };
  const badge = notes.unread > 99 ? '99+' : String(notes.unread);

  return (
    <div className="nt-bell">
      <button
        className={`menu-button nt-bell-button${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={notes.unread ? `Notifications, ${notes.unread} unread` : 'Notifications'}
        title="Notifications"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="bell" />
        {notes.unread > 0 && <span className="nt-badge">{badge}</span>}
      </button>
      {open && (
        <div className="nt-panel" role="dialog" aria-label="Notifications">
          <div className="nt-panel-head">
            <b>Notifications</b>
            <span className="spacer" />
            <label className="nt-only">
              Only show unread
              <input
                type="checkbox"
                role="switch"
                checked={onlyUnread}
                onChange={(e) => {
                  localStorage.setItem('trace.notices.unread', String(e.target.checked));
                  setOnlyUnread(e.target.checked);
                }}
              />
            </label>
          </div>
          <div className="nt-panel-bar">
            <span className="meta">{notes.unread ? `${notes.unread} unread` : 'All caught up'}</span>
            <span className="spacer" />
            <button className="link" disabled={!notes.unread} onClick={readAll}>Mark all as read</button>
          </div>
          {error && <p className="error pad">{error}</p>}
          <ul className="nt-list">
            {list === null && <li className="meta nt-empty">Loading…</li>}
            {list?.map((n) => <Row key={n.id} n={n} onOpen={openOne} />)}
            {list && !list.length && (
              <li className="nt-empty">
                <span className="empty-icon"><Icon name="bell" /></span>
                <span className="meta">
                  {onlyUnread ? "You've read everything." : 'Changes to items you are on, and due dates that pass, show here.'}
                </span>
              </li>
            )}
          </ul>
          <button className="nt-all" onClick={() => (setOpen(false), onSeeAll())}>See all notifications</button>
        </div>
      )}
    </div>
  );
}

/** Groups notifications by the day they came, newest first. */
function byDay(list: Notice[]): [string, Notice[]][] {
  const label = (at: string) => {
    const d = new Date(at);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return tr('Today');
    if (d.toDateString() === yesterday.toDateString()) return tr('Yesterday');
    return d.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  };
  const out: [string, Notice[]][] = [];
  for (const n of list) {
    const l = label(n.at);
    const last = out[out.length - 1];
    if (last && last[0] === l) last[1].push(n);
    else out.push([l, [n]]);
  }
  return out;
}

/** Every notification, with paging, read and unread, and the person's email setting. */
export function NotificationsPage({ api, notes, onOpen, onOpenRelease }: {
  api: Api; notes: NotificationsState; onOpen: (ref: string) => void; onOpenRelease: (id: string) => void;
}) {
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [list, setList] = useState<Notice[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [settings, setSettings] = useState<NoticeSettings | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.notifications({ unread: tab === 'unread', limit: 50 }).then((r) => {
      setList(r.notifications);
      setNext(r.next);
      notes.setUnread(r.unread);
    }, (e) => setError((e as Error).message));
  }, [api, tab]);
  useEffect(load, [load, notes.pushes]);
  useEffect(() => {
    api.notificationSettings().then(setSettings, () => {});
  }, [api]);

  const more = () =>
    next &&
    api.notifications({ unread: tab === 'unread', limit: 50, before: next }).then((r) => {
      setList((l) => [...(l ?? []), ...r.notifications]);
      setNext(r.next);
    }, (e) => setError((e as Error).message));

  const toggle = (n: Notice) => {
    setList((l) => l && l.map((x) => (x.id === n.id ? { ...x, read: !n.read } : x)));
    api.readNotification(n.id, !n.read).then((r) => notes.setUnread(r.unread), (e) => setError((e as Error).message));
  };
  const openOne = (n: Notice) => {
    if (!n.read) toggle(n);
    if (n.ref) onOpen(n.ref);
    else if (n.releaseId) onOpenRelease(n.releaseId);
  };
  const readAll = () => {
    setList((l) => l && (tab === 'unread' ? [] : l.map((x) => ({ ...x, read: true }))));
    api.readAllNotifications().then((r) => notes.setUnread(r.unread), (e) => setError((e as Error).message));
  };
  const setEmail = (email: boolean) => {
    setSettings((s) => s && { ...s, email });
    api.setNotificationSettings({ email }).then(setSettings, (e) => setError((e as Error).message));
  };

  return (
    <div className="for-you notices-page">
      <header className="fy-head">
        <div>
          <h1>Notifications</h1>
          <p className="meta">
            Every change to an item you're the assignee, QA assignee or reporter of, or have starred, and every due date that
            passes. Kept here until you clear them, so nothing is missed while you're away.
          </p>
        </div>
      </header>
      {error && <p className="error">{error}</p>}

      <div className="mw-bar">
        <nav className="fy-tabs" role="tablist" aria-label="Show">
          <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All</button>
          <button role="tab" aria-selected={tab === 'unread'} className={tab === 'unread' ? 'on' : ''} onClick={() => setTab('unread')}>
            Unread {notes.unread > 0 && <span className="fy-count">{notes.unread}</span>}
          </button>
        </nav>
        <span className="spacer" />
        <button disabled={!notes.unread} onClick={readAll}>Mark all as read</button>
      </div>

      <div className="nt-page">
        <div className="nt-page-list">
          {list === null && !error && <div className="fy-list"><p className="meta fy-empty">Loading…</p></div>}
          {list && !list.length && (
            <div className="fy-list fy-blank">
              <span className="empty-icon"><Icon name="bell" /></span>
              <p className="meta">{tab === 'unread' ? "You've read everything." : 'No notifications yet.'}</p>
            </div>
          )}
          {list &&
            byDay(list).map(([day, items]) => (
              <section key={day} className="fy-group">
                <h3>{day}</h3>
                <ul className="fy-list nt-list">
                  {items.map((n) => <Row key={n.id} n={n} onOpen={openOne} onToggle={toggle} />)}
                </ul>
              </section>
            ))}
          {next && <button className="link nt-more" onClick={more}>Show older</button>}
        </div>

        <aside className="nt-settings">
          <h2>How you're told</h2>
          <p className="nt-setting"><Icon name="bell" /> <span><b>In Trace</b><br /><span className="meta">Always on. The bell shows a count, live.</span></span></p>
          <label className={`nt-setting${settings?.emailReady ? '' : ' off'}`}>
            <input type="checkbox" checked={!!settings?.email && !!settings?.emailReady} disabled={!settings?.emailReady} onChange={(e) => setEmail(e.target.checked)} />
            <span>
              <b>Email me too</b>
              <br />
              <span className="meta">
                {settings && !settings.emailReady
                  ? "This server doesn't send email yet. An admin sets SMTP_URL to turn it on."
                  : 'A failed email is tried again for up to a day.'}
              </span>
            </span>
          </label>
          {settings?.timeZone && (
            <p className="meta nt-zone">
              <Icon name="clock" /> Due dates turn overdue at midnight in {settings.timeZone.replace(/_/g, ' ')}.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
