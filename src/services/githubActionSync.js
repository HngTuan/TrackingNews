import fs from 'node:fs';
import path from 'node:path';
import { fetchGigaViewerLatest } from '../adapters/gigaviewer.js';
import { isDirectSeriesUrl } from '../adapters/base.js';

const SITES = JSON.parse(fs.readFileSync(path.resolve('src/registry/sites.json'), 'utf8'));
const SORTED_SITES = [...SITES].sort((a, b) => b.domain.length - a.domain.length);
const DATA_FILE = path.resolve('data/latest.json');

const SLICES = [
  { id: 'jp-releasing', country: 'JP', status: 'RELEASING', sort: 'UPDATED_AT_DESC' },
  { id: 'kr-releasing', country: 'KR', status: 'RELEASING', sort: 'UPDATED_AT_DESC' },
  { id: 'cn-releasing', country: 'CN', status: 'RELEASING', sort: 'UPDATED_AT_DESC' },
  { id: 'jp-finished', country: 'JP', status: 'FINISHED', sort: 'POPULARITY_DESC' }
];

function matchUrlToSite(url = '') {
  const lower = url.toLowerCase();
  for (const s of SORTED_SITES) {
    const clean = s.domain.toLowerCase().replace(/\/$/, '');
    if (clean && lower.includes(clean)) return s;
  }
  return null;
}

function pickBestLink(links = []) {
  const scored = [];
  for (const lk of links) {
    if (!lk || !lk.url || !lk.url.startsWith('http')) continue;
    const matched = matchUrlToSite(lk.url);
    const direct = isDirectSeriesUrl(lk.url);
    let score = 0;
    if (matched) score += 100;
    if (direct) score += 50;
    if (['Japanese', 'Korean', 'Chinese'].includes(lk.language)) score += 25;
    if (/twitter\.com|x\.com|wikipedia|myanimelist|anilist|fandom/i.test(lk.url)) score -= 80;
    scored.push({ url: lk.url, site: lk.site || '', matched, direct, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.length && scored[0].score > 0 ? scored[0] : null;
}

function mapStatus(st) {
  if (st === 'FINISHED') return 'Hoàn thành';
  if (st === 'HIATUS') return 'Tạm ngưng';
  if (st === 'CANCELLED') return 'Đã hủy';
  if (st === 'NOT_YET_RELEASED') return 'Sắp ra';
  return 'Còn tiếp';
}

function stripHtml(str = '') {
  return String(str).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const ANILIST_QUERY = `
  query ($page: Int, $perPage: Int, $country: CountryCode, $status: MediaStatus, $sort: [MediaSort]) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { currentPage hasNextPage }
      media(type: MANGA, countryOfOrigin: $country, status: $status, sort: $sort) {
        id title { romaji english native } description(asHtml: false)
        countryOfOrigin status chapters volumes popularity trending updatedAt genres siteUrl
        coverImage { large }
        externalLinks { url site language type }
      }
    }
  }
`;

async function notifyDiscordBatch(newUpdates) {
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook || !newUpdates.length) return;
  const embeds = newUpdates.slice(0, 8).map(u => ({
    title: `${u.title} — Ch. ${u.chapterNum} (${u.rawChapter})`,
    url: u.url,
    description: `Nguồn: **${u.platform}** (${u.engine}) • ${u.status}`,
    color: 0x6366f1,
    thumbnail: u.coverUrl ? { url: u.coverUrl } : undefined,
    timestamp: new Date().toISOString()
  }));
  try {
    await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `🔔 **RawPulse Auto-Sync:** Phát hiện ${newUpdates.length} chương mới!`, embeds })
    });
  } catch {}
}

async function run() {
  if (!fs.existsSync(path.dirname(DATA_FILE))) fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

  let prev = { cursor: { sliceIdx: 0, page: 0 }, items: [] };
  if (fs.existsSync(DATA_FILE)) {
    try { prev = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch {}
  }

  const byId = new Map();
  const byTitle = new Map();
  const prevChapters = new Map();
  for (const it of (prev.items || [])) {
    byId.set(it.seriesId, it);
    byTitle.set((it.title || '').toLowerCase().trim(), it);
    prevChapters.set(it.seriesId, String(it.chapterNum || ''));
  }

  const newlyUpdated = [];
  const nowSec = Math.floor(Date.now() / 1000);

  function upsertItem(item) {
    const tKey = (item.title || '').toLowerCase().trim();
    const exist = byId.get(item.seriesId) || byTitle.get(tKey);
    if (exist) {
      const oldChap = prevChapters.get(exist.seriesId);
      if (item.chapterNum && item.chapterNum !== 'Mới' && oldChap && oldChap !== String(item.chapterNum)) {
        newlyUpdated.push({ ...exist, ...item });
      }
      if (item.coverUrl) exist.coverUrl = item.coverUrl;
      if (item.url && isDirectSeriesUrl(item.url)) exist.url = item.url;
      if (item.chapterNum && item.chapterNum !== 'Mới') {
        exist.chapterNum = item.chapterNum;
        exist.rawChapter = item.rawChapter || exist.rawChapter;
      }
      exist.status = item.status || exist.status;
      exist.minutesAgo = Math.min(exist.minutesAgo ?? 9999, item.minutesAgo ?? 0);
      exist.updatedAt = Math.max(exist.updatedAt || 0, item.updatedAt || nowSec);
    } else {
      byId.set(item.seriesId, item);
      if (tKey) byTitle.set(tKey, item);
    }
  }

  // 1. Poll all 24 GigaViewer official RSS/Atom feeds directly!
  const gigaSites = SITES.filter(s => s.engine === 'GigaViewer');
  console.log(`[ActionSync] Đang quét ${gigaSites.length} trang GigaViewer RSS...`);
  for (const site of gigaSites) {
    const entries = await fetchGigaViewerLatest(site);
    for (const e of entries.slice(0, 8)) {
      if (!e.title) continue;
      upsertItem({
        seriesId: `s-giga-${site.domain}-${e.title.toLowerCase().slice(0, 32)}`,
        title: e.title,
        nativeTitle: e.title,
        description: `Phát hành trực tiếp trên ${site.name}.`,
        type: 'Manga',
        status: 'Còn tiếp',
        chapterNum: e.chapterNum,
        rawChapter: e.rawLabel,
        platform: site.name,
        engine: 'GigaViewer',
        url: e.chapterUrl,
        coverUrl: e.coverUrl || '',
        genres: ['Manga'],
        popularity: 50000,
        trending: 80,
        minutesAgo: Math.max(0, Math.floor((nowSec - (e.publishedAt || nowSec)) / 60)),
        updatedAt: e.publishedAt || nowSec
      });
    }
  }

  // 2. Fetch 3 pages of AniList (150 series/run) advancing cursor across all 4 slices
  const cursor = prev.cursor || { sliceIdx: 0, page: 0 };
  const originMap = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua' };
  for (let step = 0; step < 3; step++) {
    if (cursor.sliceIdx >= SLICES.length) {
      cursor.sliceIdx = 0;
      cursor.page = 0;
    }
    const slice = SLICES[cursor.sliceIdx];
    const nextPage = cursor.page + 1;
    try {
      const res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          query: ANILIST_QUERY,
          variables: { page: nextPage, perPage: 50, country: slice.country, status: slice.status, sort: [slice.sort] }
        })
      });
      if (!res.ok) break;
      const json = await res.json();
      const pageData = json?.data?.Page;
      for (const m of (pageData?.media || [])) {
        const type = originMap[m.countryOfOrigin] || 'Manga';
        const title = m.title.english || m.title.romaji || m.title.native || 'Untitled';
        const best = pickBestLink(m.externalLinks || []);
        const chap = m.chapters ? String(m.chapters) : (m.volumes ? `Vol.${m.volumes}` : 'Mới');
        upsertItem({
          seriesId: `s-al-${m.id}`,
          title,
          nativeTitle: m.title.native || m.title.romaji || title,
          description: stripHtml(m.description || '').slice(0, 180),
          type,
          status: mapStatus(m.status),
          chapterNum: chap,
          rawChapter: m.chapters ? (type === 'Manhwa' ? `${chap}화` : `第${chap}話`) : mapStatus(m.status),
          platform: best && best.matched ? best.matched.name : (best && best.site ? best.site : 'AniList Official'),
          engine: best && best.matched ? best.matched.engine : (type === 'Manhwa' ? 'Manhwa KR' : type === 'Manhua' ? 'Manhua CN' : 'Official'),
          url: (best && best.url) || m.siteUrl || 'https://anilist.co',
          coverUrl: m.coverImage?.large || '',
          genres: (m.genres || []).slice(0, 3),
          popularity: m.popularity || 1000,
          trending: m.trending || 10,
          minutesAgo: m.updatedAt ? Math.max(1, Math.floor((nowSec - m.updatedAt) / 60)) : 240,
          updatedAt: m.updatedAt || nowSec
        });
      }
      if (!pageData?.pageInfo?.hasNextPage || nextPage >= 100) {
        cursor.sliceIdx = (cursor.sliceIdx + 1) % SLICES.length;
        cursor.page = 0;
      } else {
        cursor.page = nextPage;
      }
      await new Promise(r => setTimeout(r, 700));
    } catch {
      break;
    }
  }

  // Sort by freshest updatedAt and cap JSON size cleanly (~6,000 items keeps GitHub Pages load < 1s)
  const items = Array.from(byId.values())
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 6000);

  fs.writeFileSync(DATA_FILE, JSON.stringify({
    generatedAt: new Date().toISOString(),
    total: items.length,
    cursor,
    items
  }), 'utf8');

  console.log(`[ActionSync] Đã lưu ${items.length} bộ vào data/latest.json (${newlyUpdated.length} chương mới).`);
  await notifyDiscordBatch(newlyUpdated);
}

run().catch(err => { console.error(err); process.exit(1); });
