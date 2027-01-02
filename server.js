const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('node:worker_threads');
const pointViews = require('./point-views');

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const SEASONS_DIR = path.join(DATA_DIR, 'seasons');
const SUBMISSIONS_DIR = path.join(DATA_DIR, 'submissions');
const EDITOR_PASSWORD = process.env.EDITOR_PASSWORD || 'mtdv26';
const DEFAULT_SEASONS = ['Kord Breach', 'UNTAR'];
const editorTokens = new Set();

app.use(express.json({ limit: '20mb' }));

fs.mkdirSync(SEASONS_DIR, { recursive: true });
fs.mkdirSync(SUBMISSIONS_DIR, { recursive: true });
DEFAULT_SEASONS.forEach((season) => {
  fs.mkdirSync(path.join(SEASONS_DIR, season), { recursive: true });
});

function isValidName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 40
    && /^[\p{L}\p{N} _-]+$/u.test(value);
}

function getSeasonDirectory(season) {
  if (!isValidName(season)) return null;
  const directory = path.resolve(SEASONS_DIR, season);
  return directory.startsWith(`${SEASONS_DIR}${path.sep}`) ? directory : null;
}

function isEditor(req) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return token && editorTokens.has(token);
}

function isValidMap(map) {
  return typeof map === 'string' && /^[a-zA-Zа-яА-ЯёЁ0-9_-]+$/u.test(map);
}

function isValidFloor(floor) {
  return typeof floor === 'string' && /^floor--?\d+$/.test(floor);
}

// A single storage worker serializes mutations and keeps large JSON operations
// off the HTTP event loop. A failed worker takes the process down for restart.
const worker = new Worker(path.join(ROOT, 'store-worker.js'), { workerData: DATA_DIR });
const pending = new Map();
let nextRequest = 0;
worker.on('message', ({ requestId, result, error }) => {
  const { resolve, reject } = pending.get(requestId);
  pending.delete(requestId);
  if (error) reject(error);
  else resolve(result);
});

function store(action, args) {
  return new Promise((resolve, reject) => {
    const requestId = ++nextRequest;
    worker.postMessage({ requestId, action, args });
    pending.set(requestId, { resolve, reject });
  });
}

const views = pointViews(DATA_DIR, store);
const maps = fs.readdirSync(path.join(ROOT, 'map'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && isValidMap(entry.name))
  .map(entry => entry.name);

function requireEditor(req, res, next) {
  if (!isEditor(req)) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

async function requireSeason(req, res, next) {
  const input = req.method === 'GET' || req.method === 'HEAD' ? req.query : req.body;
  const season = input?.season;
  const directory = getSeasonDirectory(season);
  if (!directory) return res.status(400).json({ error: 'Invalid season' });
  const stat = await fs.promises.stat(directory).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat?.isDirectory()) return res.status(400).json({ error: 'Invalid season' });
  req.location = { season, map: input.map };
  next();
}

const requireLocation = [requireSeason, (req, res, next) => {
  const { season, map } = req.location;
  if (!isValidMap(map)) return res.status(400).json({ error: 'Invalid map' });
  req.location.pointsFile = path.join(SEASONS_DIR, season, map + '-points.json');
  next();
}];

app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/seasons', async (_req, res) => {
  try {
    const seasons = (await fs.promises.readdir(SEASONS_DIR, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
    return res.json({ seasons, defaultSeason: 'UNTAR' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not load seasons' });
  }
});

app.post('/api/login', (req, res) => {
  const { password } = req.body || {};

  if (password !== EDITOR_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  editorTokens.add(token);
  return res.json({ ok: true, token });
});

app.post('/api/save-points', requireEditor, requireLocation, async (req, res) => {
  const { points } = req.body;
  // A marker response contains derived URLs. Persisting them would replace
  // the original images in the only authoritative copy of the map.
  if (!Array.isArray(points) || points.some(point => !point || typeof point !== 'object'
      || (typeof point.image === 'string' && point.image.startsWith('/api/point-image?')))) {
    return res.status(400).json({ error: 'Expected full points' });
  }
  const { season, map } = req.location;
  await store('save', { ...req.location, points });
  res.json({ ok: true, path: `/data/seasons/${encodeURIComponent(season)}/${map}-points.json` });
});

app.get('/api/map-previews', requireSeason, async (req, res) => {
  const { season } = req.location;
  const previews = await Promise.all(maps.map(async map => {
    try {
      return [map, (await views.get(season, map)).preview];
    } catch (error) {
      // A broken import should not hide every other card.
      console.error(error);
      return [map, null];
    }
  }));
  res.json({ season, maps: Object.fromEntries(previews) });
});

app.get('/api/points', requireLocation, async (req, res) => {
  const { season, map } = req.location;
  if (req.query.view === 'markers') {
    const { markers } = await views.get(season, map);
    return res.type('json').send(markers);
  }
  const source = await views.source(season, map);
  if (source) return res.sendFile(source.file);
  res.json({ map, season, points: [] });
});

app.get('/api/point-image', requireLocation, async (req, res) => {
  const { season, map } = req.location;
  const { key } = req.query;
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) return res.sendStatus(404);
  const image = await views.image(season, map, key);
  if (!image) return res.sendStatus(404);
  res.set('Cache-Control', 'private, max-age=86400, immutable');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(image.type).send(image.bytes);
});

app.get('/api/submissions', requireEditor, requireLocation, async (req, res) => {
  res.type('json').send(await store('list', req.location));
});

app.post('/api/submissions/deduplicate', requireEditor, requireLocation, async (req, res) => {
  const result = await store('deduplicate', req.location);
  res.json(result);
});

function submissionAction(action) {
  return async (req, res) => {
    const { id } = req.params;
    if (!/^[\w-]{1,80}$/.test(id)) return res.status(400).json({ error: 'Invalid submission ID' });
    const result = await store(action, { ...req.location, id, ...req.changes });
    if (!result) return res.status(404).json({ error: 'Submission not found' });
    res.json(result);
  };
}

app.put('/api/submissions/:id', requireEditor, requireLocation, (req, res, next) => {
  const { floor, x, y, iconType, details, image } = req.body;
  if (!isValidFloor(floor)
      || ((x === undefined) !== (y === undefined))
      || (x !== undefined && (!Number.isFinite(x) || !Number.isFinite(y)))
      || typeof iconType !== 'string' || !iconType.trim()
      || typeof details !== 'string' || details.length > 10000
      || (image !== undefined && image !== null
        && (typeof image !== 'string' || image.length > 18 * 1024 * 1024))) {
    return res.status(400).json({ error: 'Invalid submission' });
  }

  const fields = { floor, iconType: iconType.trim(), details };
  if (x !== undefined) Object.assign(fields, { x, y });
  if (image !== undefined) fields.image = image;
  req.changes = { fields };
  next();
}, submissionAction('update'));

app.delete('/api/submissions/:id', requireEditor, requireLocation, submissionAction('delete'));

app.post('/api/submissions/:id/approve', requireEditor, requireLocation, (req, res, next) => {
  const { omitAuthor = false } = req.body;
  if (typeof omitAuthor !== 'boolean') return res.status(400).json({ error: 'Invalid omitAuthor' });
  req.changes = { omitAuthor };
  next();
}, submissionAction('approve'));

app.post('/api/submissions', requireLocation, async (req, res) => {
  const { point } = req.body;
  if (!point || typeof point !== 'object'
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || !isValidFloor(point.floor)
      || typeof point.iconType !== 'string' || !point.iconType.trim()
      || typeof point.details !== 'string' || point.details.length > 10000
      || (point.author !== undefined
        && (typeof point.author !== 'string' || point.author.length > 80))
      || (point.image !== null && point.image !== undefined
        && (typeof point.image !== 'string' || point.image.length > 18 * 1024 * 1024))) {
    return res.status(400).json({ error: 'Invalid submission' });
  }

  const submission = {
    ...point,
    id: crypto.randomUUID(),
    submittedAt: new Date().toISOString()
  };
  if (typeof point.author === 'string' && point.author.trim()) {
    submission.author = point.author.trim();
  } else {
    delete submission.author;
  }
  const result = await store('create', { ...req.location, submission });
  res.status(201).json(result);
});

app.use('/api', (error, req, res, next) => {
  if (res.headersSent || error.status) return next(error);
  console.error(error);
  res.status(500).json({ error: 'Could not access map data' });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, dataDir: DATA_DIR });
});

// Keep filenames stable and let repeat visits reuse artwork for an hour.
// HTML, map configuration and public point files still revalidate.
const artwork = { maxAge: '1h' };
app.use('/icons', express.static(path.join(ROOT, 'icons'), artwork));
app.use('/map', express.static(path.join(ROOT, 'map'), {
  setHeaders(res, file) {
    if (file.endsWith('.webp')) res.set('Cache-Control', 'public, max-age=3600');
  }
}));
app.get(/^\/[\w-]+\.(?:ico|woff|jpg|webp)$/, express.static(ROOT, artwork));
app.use('/data/seasons', express.static(SEASONS_DIR));
app.get('/data/:map-points.json', (req, res) => {
  if (!isValidMap(req.params.map)) return res.sendStatus(404);
  res.sendFile(path.join(DATA_DIR, req.params.map + '-points.json'));
});

app.listen(PORT, () => {
  console.log(`Listening on ${PORT}`);
  console.log(`data: ${DATA_DIR}`);
});
