-- Which optional features a workspace has switched. No row means nobody chose, so the feature's own
-- default holds (`optional` in its feature.ts).
CREATE TABLE workspace_features (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  feature      text NOT NULL,
  is_on        boolean NOT NULL,
  changed_by   text NOT NULL,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, feature)
);
