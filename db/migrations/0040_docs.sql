-- Docs: each project is a space of pages, as in Confluence, kept next to the work they describe.
-- Pages nest in a tree, keep every saved version, take comments (on the page or on a quoted
-- passage) and remember which work items, test cases and other pages they mention, so an item
-- can list the pages about it and a page can warn when the work it describes has moved on.
ALTER TABLE projects ADD COLUMN next_doc_number int NOT NULL DEFAULT 1;

CREATE TABLE doc_pages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       int  NOT NULL,
  parent_id    uuid REFERENCES doc_pages(id) ON DELETE SET NULL,
  -- Order among siblings, smallest first.
  position     double precision NOT NULL DEFAULT 0,
  title        text NOT NULL,
  emoji        text NOT NULL DEFAULT '',
  -- Markdown, with Trace's own extensions (live refs, [[page]] links, ```tql and ```release blocks).
  body         text NOT NULL DEFAULT '',
  -- draft, in_review or verified. A verified page can expire, and then asks to be checked again.
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'verified')),
  verified_until date,
  -- When someone last confirmed the page still holds; work that changed before then is not news.
  verified_at  timestamptz,
  owner_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  version      int  NOT NULL DEFAULT 1,
  created_by   text NOT NULL,
  updated_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  search       tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('english', body), 'B')
  ) STORED,
  UNIQUE (project_id, number),
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE INDEX doc_pages_tree_idx ON doc_pages (project_id, parent_id, position);
CREATE INDEX doc_pages_search_idx ON doc_pages USING gin (search);

CREATE TABLE doc_page_versions (
  page_id    uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  version    int  NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  note       text NOT NULL DEFAULT '',
  actor      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, version)
);

CREATE TABLE doc_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id     uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  author_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  actor       text NOT NULL,
  body        text NOT NULL,
  -- The passage an inline comment is about; '' for a comment on the whole page.
  quote       text NOT NULL DEFAULT '',
  resolved_at timestamptz,
  resolved_by text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX doc_comments_page_idx ON doc_comments (page_id, created_at);

-- What a page mentions, worked out on every save: one row per item, case or page.
CREATE TABLE doc_refs (
  page_id        uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  work_item_id   uuid REFERENCES work_items(id) ON DELETE CASCADE,
  test_case_id   uuid REFERENCES test_cases(id) ON DELETE CASCADE,
  target_page_id uuid REFERENCES doc_pages(id) ON DELETE CASCADE,
  CHECK (num_nonnulls(work_item_id, test_case_id, target_page_id) = 1)
);
CREATE UNIQUE INDEX doc_refs_item_idx ON doc_refs (work_item_id, page_id) WHERE work_item_id IS NOT NULL;
CREATE UNIQUE INDEX doc_refs_case_idx ON doc_refs (test_case_id, page_id) WHERE test_case_id IS NOT NULL;
CREATE UNIQUE INDEX doc_refs_page_idx ON doc_refs (target_page_id, page_id) WHERE target_page_id IS NOT NULL;
CREATE INDEX doc_refs_from_idx ON doc_refs (page_id);
