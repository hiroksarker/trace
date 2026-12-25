-- A page's structured content: the editor's document (ProseMirror JSON), which keeps what Markdown
-- can't hold, such as expands, column layouts, merged table cells and colours from Confluence.
-- NULL means the Markdown body is the whole page. When set, body is the Markdown copy of it,
-- which search, mentions, checklists and history diffs keep reading.
ALTER TABLE doc_pages ADD COLUMN content jsonb;
ALTER TABLE doc_page_versions ADD COLUMN content jsonb;
