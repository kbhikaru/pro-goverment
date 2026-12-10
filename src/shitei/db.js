// D1 のテーブル定義（起動時に IF NOT EXISTS で作る）

export const SCHEMA_VERSION = 'shitei-v1';

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS municipalities (
    code TEXT PRIMARY KEY, name TEXT NOT NULL, pref_code TEXT NOT NULL, pref_name TEXT NOT NULL,
    url TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 3,
    status TEXT NOT NULL DEFAULT 'new', next_try INTEGER NOT NULL DEFAULT 0,
    robots TEXT, hubs INTEGER NOT NULL DEFAULT 0, fetches INTEGER NOT NULL DEFAULT 0,
    error TEXT, discovered_at TEXT, checked_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_muni_queue ON municipalities(status, priority, next_try)`,
  `CREATE TABLE IF NOT EXISTS pages (
    url TEXT PRIMARY KEY, muni_code TEXT NOT NULL, kind TEXT NOT NULL, title TEXT,
    hash TEXT, next_check INTEGER NOT NULL DEFAULT 0, fails INTEGER NOT NULL DEFAULT 0, checked_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_pages_due ON pages(next_check)`,
  `CREATE TABLE IF NOT EXISTS facilities (
    id INTEGER PRIMARY KEY AUTOINCREMENT, muni_code TEXT NOT NULL, name TEXT NOT NULL, category TEXT,
    manager TEXT, period_start TEXT, period_end TEXT, period_text TEXT, source_url TEXT,
    updated_at TEXT, UNIQUE(muni_code, name))`,
  `CREATE INDEX IF NOT EXISTS idx_fac_end ON facilities(period_end)`,
  `CREATE TABLE IF NOT EXISTS recruitments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE, muni_code TEXT NOT NULL,
    title TEXT, facility TEXT, category TEXT, status TEXT, deadline TEXT, briefing TEXT,
    period_start TEXT, period_end TEXT, updated TEXT, summary TEXT, fit TEXT, attachments TEXT,
    found_at TEXT NOT NULL, notified INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS idx_rec_found ON recruitments(found_at)`,
  `CREATE INDEX IF NOT EXISTS idx_rec_deadline ON recruitments(deadline)`,
];

export async function ensureSchema(env) {
  if ((await env.STATE.get('state:schema')) === SCHEMA_VERSION) return;
  await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
  await env.STATE.put('state:schema', SCHEMA_VERSION);
}
