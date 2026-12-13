import { fetchGigaViewerLatest } from './gigaviewer.js';
import { fetchComiciLatest } from './comici.js';
import { normalizeChapter, politeFetch } from './base.js';

/**
 * Generic RSS / Direct-Link Extractor for Kadokawa, Square Enix, SpeedBinb, Bambi,
 * PUBLUS, CLIP STUDIO READER, Starts Publishing, Sharp Eblieva, Manhwa & Manhua sites.
 */
async function fetchGenericOfficialFeed(site) {
  const baseUrl = `https://${site.domain.replace(/\/$/, '')}`;
  const results = [];
  try {
    const res = await politeFetch(baseUrl);
    if (!res.ok) return results;
    const html = await res.text();
    const linkRe = /href="(https?:\/\/[^"]+|\/(?:detail|title|comic|episode|content|webtoon\/list)[^"]*)"[^>]*>([^<]{2,120})</gi;
    const seen = new Set();
    let m;
    while ((m = linkRe.exec(html)) !== null && results.length < 20) {
      const rawHref = m[1];
      const fullUrl = rawHref.startsWith('http') ? rawHref : `${baseUrl}${rawHref}`;
      if (!fullUrl.includes(site.domain.split('/')[0]) || seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      const title = m[2].trim();
      const { chapterNum, rawLabel } = normalizeChapter(title);
      results.push({
        title,
        chapterNum,
        rawLabel,
        chapterUrl: fullUrl,
        coverUrl: '',
        publishedAt: Math.floor(Date.now() / 1000)
      });
    }
  } catch {
    // Skip politely
  }
  return results;
}

export async function pollSiteByEngine(site) {
  switch (site.engine) {
    case 'GigaViewer':
      return fetchGigaViewerLatest(site);
    case 'Comici+':
      return fetchComiciLatest(site);
    default:
      return fetchGenericOfficialFeed(site);
  }
}
