import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { db } from './db/database.js';
import { runFullCatalogSync } from './services/fullCatalogSync.js';
import { registerSseClient, startSchedulers, broadcastEvent } from './services/scheduler.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve('public')));

// Paginated series/releases API
app.get('/api/releases', (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const q = (req.query.q || '').trim();
  const engine = req.query.engine || '';

  let sql = 'SELECT * FROM series WHERE 1=1';
  const params = [];
  if (q) {
    sql += ' AND (title LIKE ? OR native_title LIKE ? OR platform LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (engine && engine !== 'ALL') {
    sql += ' AND engine = ?';
    params.push(engine);
  }
  sql += ' ORDER BY updated_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  const rows = db.prepare(sql).all(...params);
  const total = db.prepare('SELECT COUNT(*) as c FROM series').get().c;
  res.json({ total, count: rows.length, items: rows });
});

// Export full catalog snapshot compatible with RawPulse Web UI JSON Import
app.get('/api/export', (_req, res) => {
  const rows = db.prepare('SELECT * FROM series ORDER BY updated_at DESC').all();
  const nowSec = Math.floor(Date.now() / 1000);
  const releases = rows.map(r => ({
    id: `rel-db-${r.series_id}`,
    seriesId: r.series_id,
    title: r.title,
    nativeTitle: r.native_title || r.title,
    type: r.type,
    chapterNum: r.latest_chapter || 'Mới',
    rawChapter: r.raw_chapter || 'Đang phát hành',
    platform: r.platform,
    domain: r.domain,
    engine: r.engine,
    access: r.access_type || 'Free',
    url: r.direct_url,
    coverUrl: r.cover_url || '',
    genres: JSON.parse(r.genres_json || '[]'),
    releaseDay: r.release_day || 'T3',
    minutesAgo: Math.max(0, Math.floor((nowSec - r.updated_at) / 60)),
    history: [r.raw_chapter || 'Đã đồng bộ']
  }));
  res.json({ exportedAt: new Date().toISOString(), total: releases.length, releases });
});

app.get('/api/sources', (_req, res) => {
  const rows = db.prepare('SELECT * FROM sources ORDER BY engine, name').all();
  res.json({ total: rows.length, sources: rows });
});

// Trigger full continuous sync via HTTP
let syncRunning = false;
app.post('/api/sync/all', (_req, res) => {
  if (syncRunning) return res.status(409).json({ status: 'already_running' });
  syncRunning = true;
  res.json({ status: 'started', message: 'Đang đồng bộ toàn bộ danh mục đang phát hành vào SQLite...' });
  runFullCatalogSync({
    maxPages: Infinity,
    onProgress: (p) => broadcastEvent('sync_progress', p)
  })
    .then((r) => broadcastEvent('sync_done', r))
    .catch((err) => broadcastEvent('sync_error', { message: err.message }))
    .finally(() => { syncRunning = false; });
});

// Real-time Server-Sent Events (SSE) stream
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  registerSseClient(res);
});

app.listen(PORT, () => {
  console.log(`RawPulse Full-Stack đang chạy tại http://localhost:${PORT}`);
  startSchedulers();
});
