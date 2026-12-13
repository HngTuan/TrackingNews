import { normalizeChapter, politeFetch } from './base.js';

/**
 * Comici+ Adapter (covers all 31 Comici+ sites: Champion Cross, Comic Growl, Young Champion,
 * Young Animal, Hana to Yume, Big Comics, HERO'S Web, Takecomic, etc.)
 */
export async function fetchComiciLatest(site) {
  const baseUrl = `https://${site.domain.replace(/\/$/, '')}`;
  const results = [];
  try {
    const res = await politeFetch(`${baseUrl}/`);
    if (!res.ok) return results;
    const html = await res.text();
    // Extract direct /episodes/<id> or /series/<id> links from Comici+ DOM
    const regex = /href="(\/(?:episodes|series)\/[a-zA-Z0-9_-]+\/?)"[^>]*>([^<]{2,120})</g;
    const seen = new Set();
    let m;
    while ((m = regex.exec(html)) !== null && results.length < 25) {
      const fullUrl = `${baseUrl}${m[1]}`;
      if (seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      const rawTitle = m[2].trim();
      const { chapterNum, rawLabel } = normalizeChapter(rawTitle);
      results.push({
        title: rawTitle,
        chapterNum,
        rawLabel,
        chapterUrl: fullUrl,
        coverUrl: '',
        publishedAt: Math.floor(Date.now() / 1000)
      });
    }
  } catch {
    // Graceful skip on rate-limit or network timeout
  }
  return results;
}
