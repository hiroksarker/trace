-- A copy of a Jira project also brings each ticket's comments and its links to other tickets.

-- Jira's id of a copied comment, so a later sync updates it instead of adding it again.
ALTER TABLE item_comments ADD COLUMN external_id text;
CREATE UNIQUE INDEX item_comments_external_idx ON item_comments (work_item_id, external_id) WHERE external_id IS NOT NULL;

-- The links of copied issues, by Jira's link id. One waits here until both of its tickets are copied.
CREATE TABLE jira_links (
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  source_key  text NOT NULL,
  target_key  text NOT NULL,
  link_type   text NOT NULL,
  -- The link this made here; empty when the same link was there already, or someone removed it since.
  link_id     uuid REFERENCES work_item_links(id) ON DELETE SET NULL,
  -- True once both tickets were here, so a link someone removes in Trace doesn't come back.
  applied     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id, external_id)
);
CREATE INDEX jira_links_source_idx ON jira_links (project_id, source_key);
CREATE INDEX jira_links_target_idx ON jira_links (project_id, target_key);
