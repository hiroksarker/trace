-- A second ceiling on AI spend: besides the workspace's monthly limit, an admin can cap how many
-- tokens one actor (a person or an agent token) may use in a day. It stops a single runaway or
-- misused caller from draining the whole month's budget. Null leaves it off, as before.
ALTER TABLE ai_settings ADD COLUMN daily_token_limit_per_actor bigint CHECK (daily_token_limit_per_actor > 0);
