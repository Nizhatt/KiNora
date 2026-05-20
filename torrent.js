// Torrent streaming module
// Поиск на Rutor.info + стриминг через WebTorrent

import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import WebTorrent from 'webtorrent';

// Единственный клиент на весь процесс
const client = new WebTorrent();
const cache = new Map(); // magnet -> torrent

client.on('error', err => console.error('[WebTorrent]', err.message));

// ── Rutor search ──────────────────────────────────────
export async function searchRutor(query) {
  // Rutor возвращает windows-1251
  const url = `http://rutor.info/search/0/0/000/0/${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Accept-Language': 'ru-RU,ru;q=0.9',
    },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const html = iconv.decode(buf, 'win1251');
  const $ = cheerio.load(html);

  const results = [];
  $('#index tbody tr').each((i, row) => {
    if (i === 0) return; // пропускаем заголовок
    const $row = $(row);
    const titleAnchor = $row.find('a[href*="/torrent/"]').first();
    const magnet = $row.find('a[href^="magnet:"]').attr('href') || '';
    const title  = titleAnchor.text().trim();
    const cells  = $row.find('td');
    const size   = cells.eq(cells.length - 2).text().trim();
    const seeds  = cells.last().text().trim();

    if (title && magnet) {
      results.push({ title, magnet, size, seeds });
    }
  });

  return results.slice(0, 10);
}

// ── Torrent stream (HTTP range support) ───────────────
const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.m4v', '.webm'];

function getLargestVideoFile(torrent) {
  return torrent.files
    .filter(f => VIDEO_EXTS.some(ext => f.name.toLowerCase().endsWith(ext)))
    .sort((a, b) => b.length - a.length)[0] || null;
}

export function streamTorrent(magnet, req, res) {
  const addAndStream = (torrent) => {
    const file = getLargestVideoFile(torrent);
    if (!file) {
      res.status(404).json({ error: 'No video file in torrent' });
      return;
    }

    const fileSize = file.length;
    const range    = req.headers.range;

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end   = endStr ? parseInt(endStr, 10) : fileSize - 1;
      const chunk = end - start + 1;

      res.writeHead(206, {
        'Content-Range':  `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges':  'bytes',
        'Content-Length': chunk,
        'Content-Type':   'video/mp4',
      });
      file.createReadStream({ start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Accept-Ranges':  'bytes',
        'Content-Type':   'video/mp4',
      });
      file.createReadStream().pipe(res);
    }
  };

  // Используем кешированный torrent если есть
  if (cache.has(magnet)) {
    addAndStream(cache.get(magnet));
    return;
  }

  client.add(magnet, torrent => {
    cache.set(magnet, torrent);

    // Удаляем из кеша через 30 мин неактивности
    torrent._cacheTimer = setTimeout(() => {
      cache.delete(magnet);
      torrent.destroy();
    }, 30 * 60 * 1000);

    addAndStream(torrent);
  });
}

// Список активных торрентов (для /api/torrent/status)
export function getActiveTorrents() {
  return [...cache.entries()].map(([magnet, t]) => ({
    magnet: magnet.slice(0, 60) + '...',
    name:   t.name,
    progress: (t.progress * 100).toFixed(1) + '%',
    speed:  `${(t.downloadSpeed / 1024).toFixed(0)} KB/s`,
    peers:  t.numPeers,
  }));
}
