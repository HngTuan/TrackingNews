import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'rawpulse.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS sources (
    domain TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    engine TEXT NOT NULL,
    sync_method TEXT NOT NULL,
    region TEXT DEFAULT 'JP',
    enabled INTEGER DEFAULT 1,
    status TEXT DEFAULT 'Active',
    last_checked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS series (
    series_id TEXT PRIMARY KEY,
    anilist_id INTEGER,
    title TEXT NOT NULL,
    native_title TEXT,
    type TEXT DEFAULT 'Manga',
    platform TEXT,
    domain TEXT,
    engine TEXT,
    direct_url TEXT NOT NULL,
    cover_url TEXT,
    genres_json TEXT DEFAULT '[]',
    latest_chapter TEXT,
    raw_chapter TEXT,
    access_type TEXT DEFAULT 'Free',
    release_day TEXT DEFAULT 'T3',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL,
    chapter_num TEXT,
    raw_label TEXT,
    chapter_url TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    FOREIGN KEY (series_id) REFERENCES series(series_id)
  );

  CREATE TABLE IF NOT EXISTS sync_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_series_updated ON series(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_series_engine ON series(engine);
  CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, published_at DESC);
`);

export function seedSources(sitesList) {
  const stmt = db.prepare(`
    INSERT INTO sources (domain, name, engine, sync_method, region, enabled)
    VALUES (@domain, @name, @engine, @syncMethod, @region, @enabled)
    ON CONFLICT(domain) DO UPDATE SET
      name = excluded.name,
      engine = excluded.engine,
      sync_method = excluded.sync_method
  `);
  const tx = db.transaction((items) => {
    for (const s of items) {
      stmt.run({ ...s, enabled: s.enabled ? 1 : 0 });
    }
  });
  tx(sitesList);
}

export const upsertSeriesStmt = db.prepare(`
  INSERT INTO series (
    series_id, anilist_id, title, native_title, type, platform, domain, engine,
    direct_url, cover_url, genres_json, latest_chapter, raw_chapter, access_type, release_day, updated_at
  ) VALUES (
    @series_id, @anilist_id, @title, @native_title, @type, @platform, @domain, @engine,
    @direct_url, @cover_url, @genres_json, @latest_chapter, @raw_chapter, @access_type, @release_day, @updated_at
  )
  ON CONFLICT(series_id) DO UPDATE SET
    title = COALESCE(excluded.title, series.title),
    native_title = COALESCE(excluded.native_title, series.native_title),
    platform = COALESCE(excluded.platform, series.platform),
    domain = COALESCE(excluded.domain, series.domain),
    engine = COALESCE(excluded.engine, series.engine),
    direct_url = CASE WHEN length(excluded.direct_url) > length(series.direct_url) THEN excluded.direct_url ELSE series.direct_url END,
    cover_url = COALESCE(NULLIF(excluded.cover_url, ''), series.cover_url),
    latest_chapter = COALESCE(excluded.latest_chapter, series.latest_chapter),
    raw_chapter = COALESCE(excluded.raw_chapter, series.raw_chapter),
    updated_at = MAX(series.updated_at, excluded.updated_at)
`);

export const upsertChapterStmt = db.prepare(`
  INSERT OR IGNORE INTO chapters (id, series_id, chapter_num, raw_label, chapter_url, published_at)
  VALUES (@id, @series_id, @chapter_num, @raw_label, @chapter_url, @published_at)
`);

export function getSyncValue(key, fallback = null) {
  const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSyncValue(key, value) {
  db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}
