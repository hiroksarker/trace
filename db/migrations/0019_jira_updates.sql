-- Keeping copied Jira issues up to date. Each copied issue remembers when Jira last changed
-- it and the values Trace copied, so a later run can tell what changed in Jira since, and
-- what people changed in Trace (which it keeps).
ALTER TABLE external_refs ADD COLUMN source_updated_at timestamptz;
ALTER TABLE external_refs ADD COLUMN snapshot jsonb;

-- A sync after a finished one reads new issues (keys after `after_key`) and issues
-- updated in Jira since `since`; `updated` counts the issues it changed.
ALTER TABLE import_syncs ADD COLUMN after_key text;
ALTER TABLE import_syncs ADD COLUMN since timestamptz;
ALTER TABLE import_syncs ADD COLUMN updated integer NOT NULL DEFAULT 0;
