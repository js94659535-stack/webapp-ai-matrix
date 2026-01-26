-- AI rate limit (per user, per minute)
CREATE TABLE IF NOT EXISTS ai_rate_limit (
  user_id TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,   -- epoch ms
  count INTEGER NOT NULL
);

-- AI response cache (same input -> reuse)
CREATE TABLE IF NOT EXISTS ai_cache (
  cache_key TEXT PRIMARY KEY,      -- sha256(text+mode+model)
  user_id TEXT,
  created_at INTEGER NOT NULL,      -- epoch ms
  response_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_cache_created_at ON ai_cache(created_at);
