-- The Create window, laid out per issue type as Jira's create screens are: which fields it asks
-- for, in what order, which are required, what they start with, and which sit under "More fields".

CREATE TABLE create_forms (
  item_type_id uuid PRIMARY KEY REFERENCES item_types(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- [{id, place: main|more|hidden, required, default?}]; id is a built-in field's name or a custom field's id.
  fields       jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array'),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX create_forms_project_idx ON create_forms (project_id);

-- Two more kinds of custom field: several choices from a list (Jira's checkboxes and multi-select),
-- kept as a JSON array, and long text (Jira's paragraph).
ALTER TABLE custom_fields DROP CONSTRAINT custom_fields_kind_check;
ALTER TABLE custom_fields ADD CONSTRAINT custom_fields_kind_check
  CHECK (kind IN ('text', 'long', 'select', 'multi', 'number', 'url', 'date', 'user'));

-- The Jira field a custom field was copied from (customfield_10216), so a rename in Trace or Jira doesn't copy it twice.
ALTER TABLE custom_fields ADD COLUMN external_id text;
CREATE UNIQUE INDEX custom_fields_external_idx ON custom_fields (project_id, external_id) WHERE external_id IS NOT NULL;
