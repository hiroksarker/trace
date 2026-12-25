-- Jira's Development panel lists branches, builds and deployments next to commits and
-- pull requests, so GitHub links can be those too.
ALTER TABLE item_links DROP CONSTRAINT IF EXISTS item_links_kind_check;
ALTER TABLE item_links ADD CONSTRAINT item_links_kind_check
  CHECK (kind IN ('pull_request', 'commit', 'branch', 'build', 'deployment'));
