import fs from 'node:fs';
import path from 'node:path';
import { db, seedSources, upsertSeriesStmt, getSyncValue, setSyncValue } from '../db/database.js';
import { isDirectSeriesUrl } from '../adapters/base.js';

const SITES = JSON.parse(fs.readFileSync(path.resolve('src/registry/sites.json'), 'utf8'));
seedSources(SITES);
const SORTED_SITES = [...SITES].sort((a, b) => b.domain.length - a.domain.length);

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

const ANILIST_SLICE_QUERY = `
  query ($page: Int, $perPage: Int, $country: CountryCode, $status: MediaStatus, $sort: [MediaSort]) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total currentPage lastPage hasNextPage }
      media(type: MANGA, countryOfOrigin: $country, status: $status, sort: $sort) {
        id title { romaji english native } countryOfOrigin status chapters volumes updatedAt genres siteUrl
        coverImage { large extraLarge }
        externalLinks { url site language type }
      }
    }
  }
`;

export async function runFullCatalogSync({ maxPages = Infinity, onProgress } = {}) {
  let sliceIdx = Number(getSyncValue('anilist_slice_idx', '0'));
  let page = Number(getSyncValue('anilist_last_page', '0')) + 1;
  let totalSynced = 0;
  const originMap = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua' };
  const days = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

  const savePageTx = db.transaction((mediaList) => {
    for (const m of mediaList) {
      const type = originMap[m.countryOfOrigin] || 'Manga';
      const title = m.title.english || m.title.romaji || m.title.native || 'Untitled';
      const nativeTitle = m.title.native || m.title.romaji || title;
      const best = pickBestLink(m.externalLinks || []);
      const directUrl = (best && best.url) || m.siteUrl || 'https://anilist.co';
      let domain = 'anilist.co';
      try { domain = new URL(directUrl).hostname.replace(/^www\./, ''); } catch {}
      const chap = m.chapters ? String(m.chapters) : (m.volumes ? `Vol.${m.volumes}` : 'Mới');
      const rawChap = m.chapters ? (type === 'Manhwa' ? `${chap}화` : type === 'Manhua' ? `第${chap}话` : `第${chap}話`) : 'Đang ra';
      const defaultEngine = type === 'Manhwa' ? 'Manhwa (Hàn Quốc)' : type === 'Manhua' ? 'Manhua (Trung Quốc)' : 'Kadokawa & Độc lập';

      upsertSeriesStmt.run({
        series_id: `s-al-${m.id}`,
        anilist_id: m.id,
        title,
        native_title: nativeTitle,
        type,
        platform: best && best.matched ? best.matched.name : (best && best.site ? best.site : 'AniList Official'),
        domain: best && best.matched ? best.matched.domain : domain,
        engine: best && best.matched ? best.matched.engine : defaultEngine,
        direct_url: directUrl,
        cover_url: (m.coverImage && (m.coverImage.large || m.coverImage.extraLarge)) || '',
        genres_json: JSON.stringify((m.genres || []).slice(0, 4)),
        latest_chapter: chap,
        raw_chapter: rawChap,
        access_type: best && best.matched && best.matched.engine === 'GigaViewer' ? 'Free' : 'Wait-Free',
        release_day: days[m.id % 7],
        updated_at: m.updatedAt || Math.floor(Date.now() / 1000)
      });
    }
  });

  let fetchedPages = 0;
  while (sliceIdx < SLICES.length && fetchedPages < maxPages) {
    const slice = SLICES[sliceIdx];
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        query: ANILIST_SLICE_QUERY,
        variables: { page, perPage: 50, country: slice.country, status: slice.status, sort: [slice.sort] }
      })
    });

    if (res.status === 429) {
      const waitSec = Math.min(65, Number(res.headers.get('Retry-After')) || 25);
      console.log(`[AniList] Rate-limited (429), chờ ${waitSec}s...`);
      await new Promise(r => setTimeout(r, waitSec * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);

    const json = await res.json();
    const pageData = json?.data?.Page;
    const mediaList = pageData?.media || [];
    savePageTx(mediaList);

    totalSynced += mediaList.length;
    setSyncValue('anilist_slice_idx', sliceIdx);
    setSyncValue('anilist_last_page', page);
    fetchedPages++;

    const info = pageData?.pageInfo || {};
    console.log(`[FullSync:${slice.id}] Trang ${page}/${info.lastPage || '?'} — +${mediaList.length} bộ (Tổng: ${totalSynced})`);
    if (onProgress) onProgress({ slice: slice.id, page, syncedInRun: totalSynced });

    if (!info.hasNextPage || page >= 100) {
      sliceIdx++;
      page = 1;
      setSyncValue('anilist_slice_idx', sliceIdx >= SLICES.length ? 0 : sliceIdx);
      setSyncValue('anilist_last_page', 0);
    } else {
      page++;
    }
    await new Promise(r => setTimeout(r, 850));
  }
  return { totalSynced };
}

if (process.argv.includes('--all')) {
  runFullCatalogSync({ maxPages: Infinity })
    .then(r => console.log(`[FullSync] Hoàn tất toàn bộ các lát cắt! Tổng: ${r.totalSynced} bộ.`))
    .catch(err => { console.error('[FullSync] Lỗi:', err.message); process.exit(1); });
}
