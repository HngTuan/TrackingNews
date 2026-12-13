import cron from 'node-cron';
import { db, upsertSeriesStmt, upsertChapterStmt } from '../db/database.js';
import { pollSiteByEngine } from '../adapters/registryAdapters.js';
import { runFullCatalogSync } from './fullCatalogSync.js';

const sseClients = new Set();

export function registerSseClient(res) {
  sseClients.add(res);
  res.on('close', () => sseClients.delete(res));
}

export function broadcastEvent(eventName, payload) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try { client.write(data); } catch {}
  }
}

async function notifyDiscord(item) {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embeds: [{
          title: `${item.title} — Ch. ${item.chapterNum} (${item.rawLabel})`,
          url: item.chapterUrl,
          description: `Nguồn chính thức: **${item.platform}** (${item.engine})`,
          color: 0x6366f1,
          thumbnail: item.coverUrl ? { url: item.coverUrl } : undefined,
          timestamp: new Date().toISOString()
        }]
      })
    });
  } catch {}
}

export async function pollTier(engines) {
  const placeholders = engines.map(() => '?').join(',');
  const sites = db.prepare(`SELECT * FROM sources WHERE enabled = 1 AND engine IN (${placeholders})`).all(...engines);

  for (const site of sites) {
    const updates = await pollSiteByEngine(site);
    db.prepare('UPDATE sources SET last_checked_at = ? WHERE domain = ?').run(new Date().toISOString(), site.domain);

    for (const u of updates) {
      const seriesId = `s-live-${site.domain}-${u.title.toLowerCase().slice(0, 40)}`;
      const chapId = `${seriesId}-${u.chapterNum}-${u.chapterUrl}`;
      const info = upsertChapterStmt.run({
        id: chapId,
        series_id: seriesId,
        chapter_num: u.chapterNum,
        raw_label: u.rawLabel,
        chapter_url: u.chapterUrl,
        published_at: u.publishedAt
      });

      if (info.changes > 0) {
        upsertSeriesStmt.run({
          series_id: seriesId,
          anilist_id: null,
          title: u.title,
          native_title: u.title,
          type: site.region === 'KR' ? 'Manhwa' : site.region === 'CN' ? 'Manhua' : 'Manga',
          platform: site.name,
          domain: site.domain,
          engine: site.engine,
          direct_url: u.chapterUrl,
          cover_url: u.coverUrl || '',
          genres_json: '[]',
          latest_chapter: u.chapterNum,
          raw_chapter: u.rawLabel,
          access_type: 'Free',
          release_day: 'T3',
          updated_at: u.publishedAt
        });

        const payload = { ...u, platform: site.name, domain: site.domain, engine: site.engine };
        broadcastEvent('new_chapter', payload);
        await notifyDiscord(payload);
      }
    }
    await new Promise(r => setTimeout(r, 350));
  }
}

export function startSchedulers() {
  // Tier 1: GigaViewer RSS (24 sites) every 3 minutes
  cron.schedule('*/3 * * * *', () => pollTier(['GigaViewer']).catch(console.error));
  // Tier 2: Comici+, Kadokawa, Square Enix, Bambi every 10 minutes
  cron.schedule('*/10 * * * *', () => pollTier(['Comici+', 'Kadokawa & Độc lập', 'Square Enix', 'Bambi']).catch(console.error));
  // Tier 3: SpeedBinb, PUBLUS, CLIP STUDIO, Starts, Sharp, Manhwa, Manhua every 30 minutes
  cron.schedule('*/30 * * * *', () => pollTier(['SpeedBinb', 'PUBLUS / NFBR', 'CLIP STUDIO READER', 'Starts Publishing', 'Sharp Eblieva', 'Manhwa (Hàn Quốc)', 'Manhua (Trung Quốc)']).catch(console.error));
  // Daily full catalog metadata & cover sync at 03:00
  cron.schedule('0 3 * * *', () => runFullCatalogSync({ maxPages: Infinity }).catch(console.error));
  console.log('[Scheduler] Đã kích hoạt lịch quét phân tầng 3 tầng cho 172 nguồn chính thức.');
}

if (process.argv.includes('--once')) {
  console.log('[Poll] Chạy thử 1 vòng quét GigaViewer RSS...');
  pollTier(['GigaViewer']).then(() => console.log('[Poll] Hoàn tất!')).catch(console.error);
}
