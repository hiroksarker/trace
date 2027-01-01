-- Each test design of a ticket is a version of it. Drafts nobody decided on before a newer version came stay
-- readable with their own version, and no longer wait for a review.
ALTER TABLE ai_drafts ADD COLUMN replaced_at timestamptz;
