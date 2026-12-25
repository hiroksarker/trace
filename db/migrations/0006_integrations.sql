-- Where an item or test case came from (a Jira key, a TestRail case id), so
-- re-running an import updates nothing twice and people can find the old id.
CREATE TABLE external_refs (
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source       text NOT NULL CHECK (source IN ('jira', 'testrail')),
  external_key text NOT NULL,
  entity_type  text NOT NULL CHECK (entity_type IN ('work_item', 'test_case')),
  entity_id    uuid NOT NULL,
  imported_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, source, external_key)
);
CREATE INDEX external_refs_entity_idx ON external_refs (entity_id);

-- Pull requests and commits that mention an item (such as WEB-12).
CREATE TABLE item_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('pull_request', 'commit')),
  external_id  text NOT NULL,
  url          text NOT NULL,
  title        text NOT NULL,
  state        text NOT NULL,
  author       text,
  repo         text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_item_id, kind, external_id)
);

-- One GitHub webhook secret per workspace, encrypted with TRACE_SECRET_KEY.
CREATE TABLE github_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  secret_enc   text NOT NULL,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
