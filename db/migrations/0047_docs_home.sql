-- Docs home, as Confluence's: what each person viewed lately, the spaces they star, each space's
-- shortcuts, and short summaries of pages for the activity feed.

-- Who viewed which page, when last and how often: Recent for them, Popular for everyone.
CREATE TABLE doc_views (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id   uuid NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  views     int NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, page_id)
);
CREATE INDEX doc_views_recent_idx ON doc_views (user_id, viewed_at DESC);
CREATE INDEX doc_views_page_idx ON doc_views (page_id, viewed_at DESC);

-- A space inside a project's Docs: 'own' for the project's own pages, or a Confluence link's id.
CREATE TABLE doc_space_stars (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  space      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_id, space)
);

-- Links pinned at the top of a space's sidebar: pages of the space or any web address.
CREATE TABLE doc_shortcuts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  space      text NOT NULL,
  title      text NOT NULL,
  url        text NOT NULL,
  position   int NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX doc_shortcuts_space_idx ON doc_shortcuts (project_id, space, position);

-- A model's two-line summary of a page, for the feed; kept until the page changes.
ALTER TABLE doc_pages ADD COLUMN ai_summary text, ADD COLUMN ai_summary_version int;
