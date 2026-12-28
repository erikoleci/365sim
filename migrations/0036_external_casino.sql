-- External casino providers (first one: AG GAME). The player's balance stays in users.balance / users.balance_eur; these tables only
-- hold the catalogue, the sessions and the transaction log of the provider's wallet callbacks. `provider` keeps the wallet reusable.
CREATE TABLE IF NOT EXISTS ext_casino_vendors (
  provider TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  logo_url TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, code)
);
CREATE TABLE IF NOT EXISTS ext_casino_games (
  provider TEXT NOT NULL,
  game_code TEXT NOT NULL,
  name TEXT NOT NULL,
  vendor_code TEXT NOT NULL,
  category TEXT,
  image_url TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  position INTEGER NOT NULL DEFAULT 0,
  synced_at BIGINT NOT NULL,
  PRIMARY KEY (provider, game_code)
);
CREATE INDEX IF NOT EXISTS ext_casino_games_list_idx ON ext_casino_games (provider, active, vendor_code, position);

-- The id a provider knows a player by: random, so neither the username nor our user id leaves the site.
CREATE TABLE IF NOT EXISTS ext_casino_players (
  provider TEXT NOT NULL,
  ext_player_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (provider, ext_player_id),
  UNIQUE (provider, user_id)
);
CREATE TABLE IF NOT EXISTS ext_casino_sessions (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  status TEXT NOT NULL, -- CREATED | FAILED
  error_code TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ext_casino_sessions_user_idx ON ext_casino_sessions (user_id, provider, created_at DESC);
CREATE TABLE IF NOT EXISTS ext_casino_favorites (
  provider TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_code TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (provider, user_id, game_code)
);

-- One row per bet of the provider: what was taken, what was paid, and whether it was cancelled.
CREATE TABLE IF NOT EXISTS ext_casino_bets (
  provider TEXT NOT NULL,
  bet_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  game_code TEXT,
  round_id TEXT,
  opened_by TEXT NOT NULL, -- bet | bet_win | cancel (cancel = the cancellation arrived before the bet)
  staked NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('OPEN','SETTLED','CANCELLED')),
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (provider, bet_id)
);

-- Append-only log of the money callbacks. The UNIQUE key is what makes a repeated callback harmless.
CREATE TABLE IF NOT EXISTS ext_casino_transactions (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('bet','settle','cancel')),
  transaction_id TEXT NOT NULL,
  merchant_ref TEXT NOT NULL UNIQUE,
  bet_id TEXT NOT NULL,
  round_id TEXT,
  game_code TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL CHECK (currency IN ('ALL','EUR')),
  debit NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0,
  balance_before NUMERIC(14,2) NOT NULL,
  balance_after NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('APPLIED','REJECTED')),
  reject_reason TEXT,
  fingerprint TEXT NOT NULL, -- hash of the business fields: same id with other amounts is a conflict, not a retry
  trace_id TEXT,
  created_at BIGINT NOT NULL,
  UNIQUE (provider, action, transaction_id)
);
CREATE INDEX IF NOT EXISTS ext_casino_transactions_user_idx ON ext_casino_transactions (user_id, id DESC);
CREATE INDEX IF NOT EXISTS ext_casino_transactions_bet_idx ON ext_casino_transactions (provider, bet_id);

-- Replay protection and a redacted log of every callback (no signature, no payload, no player id).
CREATE TABLE IF NOT EXISTS ext_casino_nonces (
  provider TEXT NOT NULL,
  nonce TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (provider, nonce)
);
CREATE INDEX IF NOT EXISTS ext_casino_nonces_at_idx ON ext_casino_nonces (created_at);
CREATE TABLE IF NOT EXISTS ext_casino_callback_log (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  trace_id TEXT,
  transaction_id TEXT,
  code TEXT NOT NULL,
  detail TEXT,
  duration_ms INTEGER NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ext_casino_callback_log_at_idx ON ext_casino_callback_log (created_at DESC);
