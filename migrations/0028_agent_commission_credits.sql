-- Agent commission paid out as credit every night (server/agentCommissionCredit.js).
-- One row per ticket that earned commission: it makes the nightly credit idempotent (a ticket is credited once, even after a
-- restart or with two servers) and lets a ticket cancelled / refunded later take its commission back.
CREATE TABLE IF NOT EXISTS agent_commission_credits (
  bet_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount NUMERIC(14,4) NOT NULL,
  day TEXT NOT NULL,                -- the ticket's day (Europe/Tirane), YYYY-MM-DD
  credited_at BIGINT NOT NULL,
  reversed_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_agent_commission_credits_agent ON agent_commission_credits (agent_id, credited_at);
CREATE INDEX IF NOT EXISTS idx_agent_commission_credits_open ON agent_commission_credits (bet_id) WHERE reversed_at IS NULL;
