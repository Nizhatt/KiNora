// HDRezka stream extractor
// Поиск + получение прямых видеопотоков с hdrezka.ag

import fetch from 'node-fetch';
import * as cheerio from 'cheerio';

const BASE = 'https://hdrezka.ag';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,*/*;q=0.9',
};

// ── Search ────────────────────────────────────────────
export async function search(query) {
  const res = await fetch(
    `${BASE}/search/?do=search&subaction=search&q=${encodeURIComponent(query)}`,
    { headers: HEADERS }
  );
  const html = await res.text();
  const $ = cheerio.load(html);

  const results = [];
  $('.b-content__inline_item').each((_, el) => {
    const $el = $(el);
    const link = $el.find('a.b-content__inline_item-link').attr('href')
      || $el.find('a[href*="/films/"], a[href*="/series/"], a[href*="/cartoons/"], a[href*="/animation/"]').first().attr('href')
      || '';
    const title = $el.find('.b-content__inline_item-link div').first().text().trim();
    const meta  = $el.find('.b-content__inline_item-link div').last().text().trim();
    const poster = $el.find('img').attr('src') || '';
    const idMatch = link.match(/\/(\d+)-/);

    if (title && link) {
      results.push({
        id:     idMatch?.[1] || '',
        title,
        meta,
        link:   link.startsWith('http') ? link : BASE + link,
        poster,
      });
    }
  });

  return results.slice(0, 8);
}

// ── Page info: film ID, translators, seasons ──────────
export async function getPageInfo(pageUrl) {
  const res = await fetch(pageUrl, { headers: HEADERS });
  const html = await res.text();
  const $ = cheerio.load(html);

  // Film ID: extract from URL or page
  const urlIdMatch = pageUrl.match(/\/(\d+)-/);
  const pageIdMatch = html.match(/initCDNMoviesPayload.*?"id":\s*(\d+)/)
    || html.match(/"id_nums":\s*"?(\d+)"?/)
    || html.match(/\$\.post[^,]+,\s*\{[^}]*"id":\s*"?(\d+)"?/);
  const filmId = urlIdMatch?.[1] || pageIdMatch?.[1] || '';

  // Is movie or series?
  const isMovie = !html.includes('b-simple_episode__item') && !$('.b-simple_season__item').length;

  // Translators
  const translators = [];
  $('.b-translators__item').each((_, el) => {
    const $el = $(el);
    const id = $el.attr('data-translator_id') || '';
    const name = $el.text().trim();
    if (id) translators.push({ id, name, isDefault: $el.hasClass('active') });
  });

  // Fallback: inline translator_id
  if (!translators.length) {
    const m = html.match(/data-translator_id="(\d+)"/);
    if (m) translators.push({ id: m[1], name: 'По умолчанию', isDefault: true });
  }

  // Seasons (for series)
  const seasons = [];
  if (!isMovie) {
    $('.b-simple_season__item').each((_, el) => {
      const $el = $(el);
      seasons.push({ id: $el.attr('data-tab_id') || '', title: $el.text().trim() });
    });
  }

  return { filmId, isMovie, translators, seasons };
}

// ── Decrypt HDRezka stream URL ────────────────────────
// HDRezka вставляет "мусорные" строки в base64 и разделяет части через //_//
function decryptUrl(encrypted) {
  const TRASH = [
    '#h', '@#', '!$', '^!', '##', '^^', '$$', '@@', '!!',
    '#@', '@!', '!#', '#!', '!@', '$!', '$@', '@$',
    '^@', '@^', '^$', '$^', '#$', '$#', '^#', '#^', '!^',
  ];

  const parts = encrypted.split('//_//');

  // Пробуем разные наборы мусорных символов (защита менялась со временем)
  const trashCombinations = [
    TRASH,
    ['@#', '!$', '^!', '##'],
    ['#h'],
    [],  // вообще без удаления (если base64 чистый)
  ];

  for (const trash of trashCombinations) {
    try {
      const decoded = parts.map(part => {
        let clean = part;
        // Удаляем длинные строки первыми (чтобы не сломать более короткие)
        [...trash].sort((a, b) => b.length - a.length)
          .forEach(t => { clean = clean.split(t).join(''); });
        return Buffer.from(clean, 'base64').toString('utf-8');
      }).join('');

      // Валидация: декодированный URL должен содержать видео-ссылки
      if (decoded.includes('http') && (
        decoded.includes('.mp4') ||
        decoded.includes('.m3u8') ||
        decoded.includes('[360p]') ||
        decoded.includes('[480p]') ||
        decoded.includes('[720p]') ||
        decoded.includes('[1080p]')
      )) {
        return decoded;
      }
    } catch { /* try next */ }
  }

  return null;
}

function parseQualities(decoded) {
  // Формат: [360p]https://url1 or https://url1_backup,[720p]https://url2 ...
  const qualities = {};
  const re = /\[(\d+p)\](https?:\/\/\S+?)(?:\s+or\s+https?:\/\/\S+?)?(?:,\[|$)/g;
  let m;
  while ((m = re.exec(decoded + ',[end]')) !== null) {
    qualities[m[1]] = m[2];
  }
  // Fallback: более простой парсинг
  if (!Object.keys(qualities).length) {
    decoded.split(',').forEach(chunk => {
      const qm = chunk.match(/\[(\d+p)\](https?:\/\/[^\s,]+)/);
      if (qm) qualities[qm[1]] = qm[2];
    });
  }
  return qualities;
}

// ── Get stream URL ─────────────────────────────────────
export async function getStream(filmId, translatorId, season = 1, episode = 1, isMovie = false) {
  const body = new URLSearchParams({
    id:            String(filmId),
    translator_id: String(translatorId),
    is_camrip:     '0',
    is_ads:        '0',
    is_director:   '0',
    action:        isMovie ? 'get_movie' : 'get_stream',
  });
  if (!isMovie) {
    body.set('season',  String(season));
    body.set('episode', String(episode));
  }

  const res = await fetch(`${BASE}/ajax/get_cdn_series/`, {
    method: 'POST',
    headers: {
      ...HEADERS,
      'Content-Type':    'application/x-www-form-urlencoded',
      'Referer':         BASE + '/',
      'X-Requested-With': 'XMLHttpRequest',
      'Origin':          BASE,
    },
    body: body.toString(),
  });

  const data = await res.json();
  if (!data.success) throw new Error(data.message || 'HDRezka API вернул ошибку');

  const decrypted = decryptUrl(data.url);
  if (!decrypted) throw new Error(`Не удалось расшифровать URL. raw="${data.url?.slice(0, 80)}"`);

  const qualities = parseQualities(decrypted);
  const streamUrl = qualities['1080p'] || qualities['720p'] || qualities['480p']
    || qualities['360p'] || Object.values(qualities)[0] || null;

  if (!streamUrl) throw new Error('Не найден подходящий поток в расшифрованном URL');

  return {
    streamUrl,
    qualities,
    subtitle:      data.subtitle   || null,
    subtitlesList: data.subtitles  || [],
    rawDecrypted:  decrypted,       // для отладки
  };
}

// ── Full pipeline ─────────────────────────────────────
export async function findAndStream(query, episode = 1, year = null) {
  // 1. Search
  const results = await search(query);
  if (!results.length) return { error: 'NOT_FOUND' };

  // 2. Best match (по году если задан)
  let best = results[0];
  if (year) {
    const withYear = results.find(r => r.meta.includes(String(year)));
    if (withYear) best = withYear;
  }

  // 3. Page info
  const info = await getPageInfo(best.link);
  if (!info.filmId) return { error: 'NO_FILM_ID', result: best };

  // 4. Default translator
  const translator = info.translators.find(t => t.isDefault) || info.translators[0];
  if (!translator) return { error: 'NO_TRANSLATOR', info };

  // 5. Stream
  const stream = await getStream(
    info.filmId,
    translator.id,
    info.isMovie ? 1 : 1,
    info.isMovie ? 1 : episode,
    info.isMovie,
  );

  return {
    ok: true,
    streamUrl:         stream.streamUrl,
    qualities:         stream.qualities,
    subtitle:          stream.subtitle,
    translators:       info.translators,
    currentTranslator: translator,
    isMovie:           info.isMovie,
    seasons:           info.seasons,
    title:             best.title,
    poster:            best.poster,
    filmId:            info.filmId,
  };
}
