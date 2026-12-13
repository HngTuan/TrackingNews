import { XMLParser } from 'fast-xml-parser';
import { normalizeChapter, politeFetch } from './base.js';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

/**
 * GigaViewer Adapter (covers all 24 GigaViewer sites: Shonen Jump+, Tonari no Young Jump,
 * Sunday Webry, Comic Days, Kurage Bunch, MAGCOMI, Comic Gardo, Comic Zenon, etc.)
 */
export async function fetchGigaViewerLatest(site) {
  const baseUrl = `https://${site.domain.replace(/\/$/, '')}`;
  const candidates = [`${baseUrl}/atom`, `${baseUrl}/rss`];

  for (const feedUrl of candidates) {
    try {
      const res = await politeFetch(feedUrl);
      if (!res.ok) continue;
      const xml = await res.text();
      const parsed = parser.parse(xml);

      // Atom format
      if (parsed.feed && parsed.feed.entry) {
        const entries = Array.isArray(parsed.feed.entry) ? parsed.feed.entry : [parsed.feed.entry];
        return entries.slice(0, 30).map((e) => {
          const title = typeof e.title === 'object' ? e.title['#text'] : String(e.title || '');
          const linkObj = Array.isArray(e.link) ? e.link.find(l => l['@_rel'] === 'alternate') || e.link[0] : e.link;
          const chapterUrl = (linkObj && linkObj['@_href']) || baseUrl;
          const { chapterNum, rawLabel } = normalizeChapter(title);
          const publishedAt = e.updated || e.published ? Math.floor(new Date(e.updated || e.published).getTime() / 1000) : Math.floor(Date.now() / 1000);
          return {
            title: title.replace(/^\[.*?\]\s*/, '').trim(),
            chapterNum,
            rawLabel,
            chapterUrl,
            coverUrl: (e['media:thumbnail'] && e['media:thumbnail']['@_url']) || '',
            publishedAt
          };
        });
      }

      // RSS 2.0 format
      if (parsed.rss && parsed.rss.channel && parsed.rss.channel.item) {
        const items = Array.isArray(parsed.rss.channel.item) ? parsed.rss.channel.item : [parsed.rss.channel.item];
        return items.slice(0, 30).map((it) => {
          const title = String(it.title || '');
          const { chapterNum, rawLabel } = normalizeChapter(title);
          const publishedAt = it.pubDate ? Math.floor(new Date(it.pubDate).getTime() / 1000) : Math.floor(Date.now() / 1000);
          return {
            title: title.replace(/^\[.*?\]\s*/, '').trim(),
            chapterNum,
            rawLabel,
            chapterUrl: String(it.link || baseUrl),
            coverUrl: (it.enclosure && it.enclosure['@_url']) || '',
            publishedAt
          };
        });
      }
    } catch {
      // try next feed candidate
    }
  }
  return [];
}
