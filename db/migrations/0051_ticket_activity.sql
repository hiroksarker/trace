-- A ticket's activity, as in Jira: comments with replies, @mentions and reactions, files, time
-- logged against an estimate, and people who watch it. Every change here is also written to
-- `history` in its own transaction, so notifications reach people the same way as any other change.

CREATE TABLE item_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  -- The comment that starts the thread; replies nest one level, as in Jira.
  parent_id    uuid REFERENCES item_comments(id) ON DELETE CASCADE,
  author_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  actor        text NOT NULL,
  -- Markdown; a person is written @[Name](user:ID) and a file attachment:ID.
  body         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  edited_at    timestamptz,
  -- A removed comment that has replies stays as a gap, so its replies keep their place.
  deleted_at   timestamptz
);
CREATE INDEX item_comments_item_idx ON item_comments (work_item_id, created_at);
CREATE INDEX item_comments_parent_idx ON item_comments (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE item_comment_reactions (
  comment_id uuid NOT NULL REFERENCES item_comments(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id, emoji)
);

-- Kept in the database, like Docs files, so a backup holds everything.
CREATE TABLE item_attachments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  file_name    text NOT NULL,
  mime         text NOT NULL,
  size         bigint NOT NULL,
  data         bytea NOT NULL,
  author_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  actor        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX item_attachments_item_idx ON item_attachments (work_item_id, created_at DESC);

CREATE TABLE item_worklogs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  author_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  actor        text NOT NULL,
  minutes      int NOT NULL CHECK (minutes BETWEEN 1 AND 100000),
  worked_on    date NOT NULL DEFAULT current_date,
  note         text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX item_worklogs_item_idx ON item_worklogs (work_item_id, created_at DESC);

ALTER TABLE work_items ADD COLUMN estimate_minutes int CHECK (estimate_minutes BETWEEN 1 AND 1000000);

-- People who hear about every change to an item without being on it.
CREATE TABLE item_watchers (
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, user_id)
);

-- The fields a person keeps at the top of every ticket in a project: built-in names or custom field ids.
CREATE TABLE pinned_fields (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fields     text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, project_id)
);

-- Custom fields can also hold a day (QA Handover Date) or a person (UAT Assignee).
ALTER TABLE custom_fields DROP CONSTRAINT custom_fields_kind_check;
ALTER TABLE custom_fields ADD CONSTRAINT custom_fields_kind_check CHECK (kind IN ('text', 'select', 'number', 'url', 'date', 'user'));

-- A ticket's page lists the automation rules that ran on it.
CREATE INDEX automation_runs_ref_idx ON automation_runs (ref, at DESC) WHERE ref <> '';
