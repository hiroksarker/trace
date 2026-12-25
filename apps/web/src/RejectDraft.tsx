import { tr } from './i18n';
import { useState } from 'react';
import type { RejectReason } from './api';

export type RejectWhy = { reason?: RejectReason; note?: string };

export const REJECT_REASONS: { reason: RejectReason; label: string }[] = [
  { reason: 'wrong', label: tr('Not what the ticket says') },
  { reason: 'vague', label: tr('Too vague') },
  { reason: 'duplicate', label: tr('We have this test') },
  { reason: 'not_needed', label: tr('Not worth testing') },
  { reason: 'other', label: tr('Something else') },
];

/** Turns an AI draft down. Saying why is optional, takes one click, and is what the next drafts learn from. */
export function RejectDraft({ busy, onReject }: { busy: boolean; onReject: (why: RejectWhy) => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState<RejectReason>();
  const [note, setNote] = useState('');
  if (!asking) return <button disabled={busy} onClick={() => setAsking(true)}>Reject</button>;
  return (
    <div className="reject-why" role="group" aria-label="Why reject it?">
      <span className="reject-ask">Why? <span className="meta">Optional. The next drafts in this project learn from it.</span></span>
      <div className="reject-chips">
        {REJECT_REASONS.map((r) => (
          <button key={r.reason} type="button" className={reason === r.reason ? 'on' : ''} aria-pressed={reason === r.reason} onClick={() => setReason(reason === r.reason ? undefined : r.reason)}>
            {r.label}
          </button>
        ))}
      </div>
      {reason && <input value={note} maxLength={500} placeholder="Anything to add?" aria-label="Note" onChange={(e) => setNote(e.target.value)} />}
      <div className="reject-actions">
        <button className="primary" disabled={busy} onClick={() => onReject({ reason, note: note.trim() || undefined })}>Reject draft</button>
        <button disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}
