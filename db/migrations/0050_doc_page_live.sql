-- Live co-editing: the shared Yjs document of a page that people are editing together.
-- It holds edits not saved as a version yet, so a page's editors see the same draft and
-- nothing is lost when everyone leaves. NULL when nobody has opened the page in the editor
-- since its last save from outside the live editor (Markdown mode, a restore, a Confluence sync).
ALTER TABLE doc_pages ADD COLUMN live bytea;
ALTER TABLE doc_pages ADD COLUMN live_at timestamptz;
