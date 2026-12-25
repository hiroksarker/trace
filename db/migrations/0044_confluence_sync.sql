-- Keeping a project's Docs in step with whole Confluence spaces: every page and blog post, the
-- page tree, attachments and comments, copied in the background and brought up to date by
-- later runs, which read only what changed.

-- Where a page came from. A page copied from Confluence keeps the Confluence id, so a later run
-- finds it again even after someone moved or renamed it in Trace.
ALTER TABLE doc_pages
  ADD COLUMN source         text CHECK (source IN ('confluence')),
  ADD COLUMN source_id      text,
  -- page, blogpost, folder, or blog (the page that holds a space's blog posts).
  ADD COLUMN source_kind    text,
  -- The space it came from, as a link row below.
  ADD COLUMN source_link_id uuid,
  ADD COLUMN source_url     text,
  -- The Confluence version last copied, and the newest one Confluence listed. When they differ
  -- the body is due; a stopped run picks up exactly the pages still due.
  ADD COLUMN source_version int,
  ADD COLUMN source_latest  int,
  -- Comments and attachments are due again (a new page, a changed page, or a new comment or file).
  ADD COLUMN source_extras_due boolean NOT NULL DEFAULT false,
  ADD COLUMN synced_at      timestamptz,
  -- Set when the page is no longer in Confluence; the copy stays, so links to it keep working.
  ADD COLUMN source_removed_at timestamptz;
CREATE UNIQUE INDEX doc_pages_source_idx ON doc_pages (project_id, source, source_id) WHERE source IS NOT NULL;
CREATE INDEX doc_pages_due_idx ON doc_pages (source_link_id)
  WHERE source_version IS DISTINCT FROM source_latest OR source_extras_due;

-- Comments copied from Confluence: their Confluence id, so a later run updates or removes them.
ALTER TABLE doc_comments ADD COLUMN source_id text;
CREATE UNIQUE INDEX doc_comments_source_idx ON doc_comments (page_id, source_id) WHERE source_id IS NOT NULL;

-- Files on a page: images shown in it and documents it lists. Kept in the database, like a
-- runner's screenshots, so a backup holds everything.
CREATE TABLE doc_attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id        uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  file_name      text NOT NULL,
  mime           text NOT NULL,
  size           bigint NOT NULL,
  -- NULL when the file is larger than Trace keeps; the page then links to Confluence for it.
  data           bytea,
  source_id      text,
  -- Confluence's media id, which the page's images point at.
  source_file_id text,
  source_version int,
  source_url     text,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX doc_attachments_page_idx ON doc_attachments (page_id, file_name);
CREATE UNIQUE INDEX doc_attachments_source_idx ON doc_attachments (page_id, source_id) WHERE source_id IS NOT NULL;

-- A Confluence space kept in step with a project's Docs. One project can hold several spaces;
-- each space's home page is a top-level page and the rest nest under it, as in Confluence.
CREATE TABLE confluence_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  space_id     text NOT NULL,
  space_key    text NOT NULL,
  space_name   text NOT NULL,
  -- Run again on its own every TRACE_CONFLUENCE_SYNC_MINUTES (60 by default) when true.
  auto         boolean NOT NULL DEFAULT true,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, space_id)
);
ALTER TABLE doc_pages ADD CONSTRAINT doc_pages_source_link_fk
  FOREIGN KEY (source_link_id) REFERENCES confluence_links(id) ON DELETE SET NULL;

-- One run of a space's sync. The first copies everything; later ones re-read the space's
-- page list (cheap: no bodies) and copy only what changed since `since`.
CREATE TABLE confluence_syncs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id      uuid NOT NULL REFERENCES confluence_links(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'stopped')),
  -- 'listing' while reading the page list, then 'copying' while bodies, files and comments come in.
  phase        text NOT NULL DEFAULT 'listing',
  since        timestamptz,
  listed       int NOT NULL DEFAULT 0,
  due          int NOT NULL DEFAULT 0,
  copied       int NOT NULL DEFAULT 0,
  created      int NOT NULL DEFAULT 0,
  updated      int NOT NULL DEFAULT 0,
  removed      int NOT NULL DEFAULT 0,
  attachments  int NOT NULL DEFAULT 0,
  comments     int NOT NULL DEFAULT 0,
  warnings     jsonb NOT NULL DEFAULT '[]',
  error        text,
  started_by   text NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX confluence_syncs_link_idx ON confluence_syncs (link_id, started_at DESC);
CREATE UNIQUE INDEX confluence_syncs_running_idx ON confluence_syncs (link_id) WHERE status = 'running';
