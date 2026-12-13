export function normalizeChapter(rawTitle = '') {
  const patterns = [
    /第\s*(\d+(?:\.\d+)?)\s*[話话撃回]/,
    /(\d+(?:\.\d+)?)\s*화/,
    /(?:ch(?:apter)?\.?|ep(?:isode)?\.?|score)\s*#?(\d+(?:\.\d+)?)/i,
    /#(\d+(?:\.\d+)?)/
  ];
  for (const re of patterns) {
    const m = rawTitle.match(re);
    if (m) return { chapterNum: m[1], rawLabel: m[0] };
  }
  return { chapterNum: 'Mới', rawLabel: rawTitle.slice(0, 32) || 'Chương mới' };
}

export function isDirectSeriesUrl(url = '') {
  try {
    const u = new URL(url);
    return u.pathname.replace(/\/+$/, '').length > 1 || u.search.length > 1;
  } catch {
    return false;
  }
}

export async function politeFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'User-Agent': 'RawPulseTracker/1.0 (+official-metadata-aggregator)',
      'Accept': 'application/xml, application/rss+xml, application/json, text/html;q=0.9',
      ...(options.headers || {})
    }
  });
  return res;
}
