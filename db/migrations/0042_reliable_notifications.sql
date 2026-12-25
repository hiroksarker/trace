-- Notifications nobody misses. Every change to a work item is already written to `history` inside
-- the change's own transaction; a trigger now queues each one in the same transaction, so a change
-- that is saved is always queued, even while the broker or the notifier is down. The notifier works
-- through the queue, writes each person's notifications to their inbox and removes the queue row in
-- one transaction, so a crash part way through means "try again", never "lost" or "sent twice".

CREATE TABLE notification_queue (
  history_id bigint PRIMARY KEY REFERENCES history(id) ON DELETE CASCADE,
  queued_at  timestamptz NOT NULL DEFAULT now(),
  attempts   int NOT NULL DEFAULT 0,
  next_at    timestamptz NOT NULL DEFAULT now(),
  error      text
);
CREATE INDEX notification_queue_due ON notification_queue (next_at);

CREATE FUNCTION queue_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO notification_queue (history_id) VALUES (NEW.id);
  RETURN NEW;
END $$;

-- A first import is not news to anyone; every later change is.
CREATE TRIGGER history_notify AFTER INSERT ON history
  FOR EACH ROW WHEN (NEW.entity_type = 'work_item' AND NEW.action <> 'imported')
  EXECUTE FUNCTION queue_notification();

-- What made each notification, so the same change or the same passed due date can never notify a
-- person twice: 'history:<id>' or 'overdue:<item>:<due date>'.
ALTER TABLE notifications
  ADD COLUMN source text,
  ADD COLUMN work_item_id uuid REFERENCES work_items(id) ON DELETE CASCADE,
  -- Email, when the server has SMTP set up and the person wants it: none, pending, sent or failed.
  ADD COLUMN email_status text NOT NULL DEFAULT 'none' CHECK (email_status IN ('none', 'pending', 'sent', 'failed')),
  ADD COLUMN email_attempts int NOT NULL DEFAULT 0,
  ADD COLUMN email_next_at timestamptz,
  ADD COLUMN email_error text;
CREATE UNIQUE INDEX notifications_source_idx ON notifications (user_id, source) WHERE source IS NOT NULL;
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_email_due ON notifications (email_next_at) WHERE email_status = 'pending';

-- Each person's own settings: whether to also get notifications by email, and the time zone their
-- day ends in, so "overdue" turns at their midnight (the web app sends the browser's zone).
ALTER TABLE users
  ADD COLUMN notify_email boolean NOT NULL DEFAULT true,
  ADD COLUMN time_zone text;

-- The overdue check reads open items with a due date.
CREATE INDEX IF NOT EXISTS work_items_due_open_idx ON work_items (due_date) WHERE due_date IS NOT NULL AND status <> 'done';
