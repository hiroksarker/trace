-- On a hosted Trace, paid features (`paid` in their feature.ts) are free for a month, then need a licence.
-- trial_ends_at stays empty until a Trace that sells licences first asks, so nobody loses days to an update,
-- and one you host yourself never fills it. licence_until is the end date inside the signed key, checked when it was added.
ALTER TABLE workspaces
  ADD COLUMN trial_ends_at timestamptz,
  ADD COLUMN licence text,
  ADD COLUMN licence_until timestamptz;
