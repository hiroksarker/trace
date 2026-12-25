-- Go or no-go briefs for a release. Every brief is kept, newest shown, so a
-- team can see how the picture changed before the ship decision.
CREATE TABLE release_briefs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  brief      jsonb NOT NULL,
  model      text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_briefs_release_idx ON release_briefs (release_id, created_at DESC);
