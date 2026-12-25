-- Custom dashboards: a named, ordered list of widgets (see apps/api/src/dashboards/widgets.ts).
-- Widgets hold only queries and layout; their data is read live when the dashboard opens.
CREATE TABLE dashboards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  shared       boolean NOT NULL DEFAULT false,
  widgets      jsonb NOT NULL DEFAULT '[]',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, owner_id, name)
);
