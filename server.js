import express from 'express';
import cors from 'cors';
import { search, getPageInfo, getStream, findAndStream } from './hdrezka.js';
import { searchRutor, streamTorrent, getActiveTorrents } from './torrent.js';

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// ── Health check ──────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ ok: true, service: 'AniTrack Backend', version: '1.0.0' });
});

// ══════════════════════════════════════════════════════
//  HDRezka
// ══════════════════════════════════════════════════════

// GET /hdrezka/search?q=<query>
app.get('/hdrezka/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'q required' });
  try {
    const results = await search(q);
    res.json({ ok: true, results });
  } catch (e) {
    console.error('[HDRezka/search]', e.message);
    res.json({ error: e.message });
  }
});

// GET /hdrezka/info?url=<page_url>
app.get('/hdrezka/info', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url required' });
  try {
    const info = await getPageInfo(url);
    res.json({ ok: true, ...info });
  } catch (e) {
    console.error('[HDRezka/info]', e.message);
    res.json({ error: e.message });
  }
});

// GET /hdrezka/stream?id=&translator=&season=&episode=&movie=
app.get('/hdrezka/stream', async (req, res) => {
  const { id, translator, season = 1, episode = 1, movie = '0' } = req.query;
  if (!id || !translator) return res.status(400).json({ error: 'id and translator required' });
  try {
    const stream = await getStream(id, translator, +season, +episode, movie === '1');
    res.json({ ok: true, ...stream });
  } catch (e) {
    console.error('[HDRezka/stream]', e.message);
    res.json({ error: e.message });
  }
});

// GET /hdrezka/find?q=<query>&episode=&year=
// Полный пайплайн: поиск → страница → поток
app.get('/hdrezka/find', async (req, res) => {
  const { q, episode = 1, year } = req.query;
  if (!q) return res.status(400).json({ error: 'q required' });
  try {
    const result = await findAndStream(q, +episode, year || null);
    res.json(result);
  } catch (e) {
    console.error('[HDRezka/find]', e.message);
    res.json({ error: e.message });
  }
});

// ══════════════════════════════════════════════════════
//  Torrent
// ══════════════════════════════════════════════════════

// GET /torrent/search?q=<query>
app.get('/torrent/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'q required' });
  try {
    const results = await searchRutor(q);
    res.json({ ok: true, results });
  } catch (e) {
    console.error('[Torrent/search]', e.message);
    res.json({ error: e.message });
  }
});

// GET /torrent/stream?magnet=<magnet_uri>  (поддерживает Range)
app.get('/torrent/stream', (req, res) => {
  const { magnet } = req.query;
  if (!magnet) return res.status(400).json({ error: 'magnet required' });
  try {
    streamTorrent(decodeURIComponent(magnet), req, res);
  } catch (e) {
    console.error('[Torrent/stream]', e.message);
    if (!res.headersSent) res.status(500).json({ error: e.message });
  }
});

// GET /torrent/status
app.get('/torrent/status', (req, res) => {
  res.json({ ok: true, active: getActiveTorrents() });
});

// ── Start ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 AniTrack Backend on port ${PORT}`);
});
