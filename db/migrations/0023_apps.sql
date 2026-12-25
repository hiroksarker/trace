-- Marketplace apps: each install sends chosen events from a workspace to one place,
-- such as a Slack channel or a team's own webhook, and keeps a log of deliveries.
CREATE TABLE app_installs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  app_id text NOT NULL,
  name text NOT NULL,
  -- The destination address, sealed with TRACE_SECRET_KEY (webhook URLs are secrets).
  url_sealed text NOT NULL,
  url_hint text NOT NULL,
  -- For the generic webhook: the key that signs each body, sealed.
  signing_secret_sealed text,
  events text[] NOT NULL,
  -- Empty means every project.
  projects text[] NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(events) > 0)
);
CREATE INDEX app_installs_workspace ON app_installs (workspace_id) WHERE enabled;

CREATE TABLE app_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  install_id uuid NOT NULL REFERENCES app_installs(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  ref text NOT NULL DEFAULT '',
  -- The event as Trace published it; the body is rendered for the app at send time.
  event jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  response_code int,
  error text,
  ms int,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX app_deliveries_due ON app_deliveries (next_at) WHERE status = 'pending';
CREATE INDEX app_deliveries_install ON app_deliveries (install_id, created_at DESC);
