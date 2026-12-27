const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/seasons', (_req, res) => {
  try {
    const seasons = fs.readdirSync(SEASONS_DIR, { withFileTypes: true })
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

app.post('/api/save-points', (req, res) => {
  if (!isEditor(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { map, points, season } = req.body || {};
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map) || !Array.isArray(points)) {
    return res.status(400).json({ error: 'Invalid body' });
  }

  const filePath = path.join(seasonDirectory, `${map}-points.json`);
  try {
    fs.writeFileSync(
      filePath,
      JSON.stringify({ map, season, points }, null, 2),
      'utf8'
    );
    return res.json({ ok: true, path: `/data/seasons/${encodeURIComponent(season)}/${map}-points.json` });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Write failed' });
  }
});

app.get('/api/points', (req, res) => {
  const { map, season } = req.query;
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)) {
    return res.status(400).json({ error: 'Invalid map or season' });
  }

  const filePath = path.join(seasonDirectory, `${map}-points.json`);
  try {
    if (fs.existsSync(filePath)) {
      return res.sendFile(filePath);
    }

    // Keep existing default-season data visible after moving to season folders.
    const legacyPath = path.join(DATA_DIR, `${map}-points.json`);
    if (season === 'Kord Breach' && fs.existsSync(legacyPath)) {
      return res.sendFile(legacyPath);
    }
    return res.json({ map, season, points: [] });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not load points' });
  }
});

app.get('/api/submissions', (req, res) => {
  if (!isEditor(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { season, map } = req.query;
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)) {
    return res.status(400).json({ error: 'Invalid map or season' });
  }

  const filePath = path.join(SUBMISSIONS_DIR, season, `${map}-submissions.json`);
  try {
    if (!fs.existsSync(filePath)) {
      return res.json({ map, season, submissions: [] });
    }

    const submissions = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(submissions)) {
      return res.status(500).json({ error: 'Submission store is invalid' });
    }
    return res.json({ map, season, submissions });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not load submissions' });
  }
});

app.put('/api/submissions/:id', (req, res) => {
  if (!isEditor(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { season, map, floor, x, y, iconType, details, image } = req.body || {};
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)
      || !/^[\w-]{1,80}$/.test(req.params.id)
      || !isValidFloor(floor)
      || ((x === undefined) !== (y === undefined))
      || (x !== undefined && (!Number.isFinite(x) || !Number.isFinite(y)))
      || typeof iconType !== 'string' || !iconType.trim()
      || typeof details !== 'string' || details.length > 10000
      || (image !== undefined && image !== null
        && (typeof image !== 'string' || image.length > 18 * 1024 * 1024))) {
    return res.status(400).json({ error: 'Invalid submission' });
  }

  const submissionsPath = path.join(SUBMISSIONS_DIR, season, `${map}-submissions.json`);
  try {
    if (!fs.existsSync(submissionsPath)) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const submissions = JSON.parse(fs.readFileSync(submissionsPath, 'utf8'));
    if (!Array.isArray(submissions)) {
      return res.status(500).json({ error: 'Submission store is invalid' });
    }
    const submission = submissions.find((item) => String(item.id) === req.params.id);
    if (!submission) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    submission.floor = floor;
    if (x !== undefined) {
      submission.x = x;
      submission.y = y;
    }
    submission.iconType = iconType.trim();
    submission.details = details;
    if (image !== undefined) submission.image = image;

    const tempPath = `${submissionsPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(submissions, null, 2), 'utf8');
    fs.renameSync(tempPath, submissionsPath);
    return res.json({ ok: true, submission });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not update submission' });
  }
});

app.delete('/api/submissions/:id', (req, res) => {
  if (!isEditor(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { season, map } = req.body || {};
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)
      || !/^[\w-]{1,80}$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid map, season, or submission ID' });
  }

  const submissionsPath = path.join(SUBMISSIONS_DIR, season, `${map}-submissions.json`);
  try {
    if (!fs.existsSync(submissionsPath)) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const submissions = JSON.parse(fs.readFileSync(submissionsPath, 'utf8'));
    if (!Array.isArray(submissions)) {
      return res.status(500).json({ error: 'Submission store is invalid' });
    }
    const submissionIndex = submissions.findIndex((item) => String(item.id) === req.params.id);
    if (submissionIndex === -1) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    submissions.splice(submissionIndex, 1);
    const tempPath = `${submissionsPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(submissions, null, 2), 'utf8');
    fs.renameSync(tempPath, submissionsPath);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not delete submission' });
  }
});

app.post('/api/submissions/:id/approve', (req, res) => {
  if (!isEditor(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { season, map, omitAuthor = false } = req.body || {};
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)
      || typeof omitAuthor !== 'boolean'
      || !/^[\w-]{1,80}$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid map, season, or submission ID' });
  }

  const pointsPath = path.join(seasonDirectory, `${map}-points.json`);
  const legacyPointsPath = path.join(DATA_DIR, `${map}-points.json`);
  const submissionsPath = path.join(SUBMISSIONS_DIR, season, `${map}-submissions.json`);
  try {
    let pointsData;
    if (fs.existsSync(pointsPath)) {
      pointsData = JSON.parse(fs.readFileSync(pointsPath, 'utf8'));
    } else if (season === 'Kord Breach' && fs.existsSync(legacyPointsPath)) {
      pointsData = JSON.parse(fs.readFileSync(legacyPointsPath, 'utf8'));
    } else {
      pointsData = { map, season, points: [] };
    }

    if (!Array.isArray(pointsData.points)) {
      return res.status(500).json({ error: 'Point store is invalid' });
    }

    const submissions = fs.existsSync(submissionsPath)
      ? JSON.parse(fs.readFileSync(submissionsPath, 'utf8'))
      : [];
    if (!Array.isArray(submissions)) {
      return res.status(500).json({ error: 'Submission store is invalid' });
    }

    const submissionIndex = submissions.findIndex((item) => String(item.id) === req.params.id);
    const existingPoint = pointsData.points.find((point) => String(point.id) === req.params.id);
    if (submissionIndex === -1 && !existingPoint) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const submission = submissionIndex >= 0 ? submissions[submissionIndex] : existingPoint;
    const point = {
      id: String(submission.id),
      floor: submission.floor,
      x: submission.x,
      y: submission.y,
      iconType: submission.iconType,
      details: submission.details || '',
      image: submission.image || null
    };
    if (!omitAuthor && typeof submission.author === 'string' && submission.author.trim()) {
      point.author = submission.author.trim();
    }
    if (existingPoint) {
      if (omitAuthor) {
        delete existingPoint.author;
      } else if (point.author) {
        existingPoint.author = point.author;
      }
    } else {
      pointsData.points.push(point);
    }

    const writeJsonAtomically = (filePath, value) => {
      const tempPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), 'utf8');
      fs.renameSync(tempPath, filePath);
    };

    writeJsonAtomically(pointsPath, { map, season, points: pointsData.points });
    if (submissionIndex >= 0) {
      submissions.splice(submissionIndex, 1);
      fs.mkdirSync(path.dirname(submissionsPath), { recursive: true });
      writeJsonAtomically(submissionsPath, submissions);
    }

    return res.json({ ok: true, point });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not approve submission' });
  }
});

app.post('/api/submissions', (req, res) => {
  const { season, map, point } = req.body || {};
  const seasonDirectory = getSeasonDirectory(season);
  if (!seasonDirectory || !fs.existsSync(seasonDirectory) || !isValidMap(map)
      || !point || typeof point !== 'object'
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

  const submissionDirectory = path.join(SUBMISSIONS_DIR, season);
  const filePath = path.join(submissionDirectory, `${map}-submissions.json`);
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
  try {
    fs.mkdirSync(submissionDirectory, { recursive: true });
    const submissions = fs.existsSync(filePath)
      ? JSON.parse(fs.readFileSync(filePath, 'utf8'))
      : [];
    if (!Array.isArray(submissions)) {
      return res.status(500).json({ error: 'Submission store is invalid' });
    }
    submissions.push(submission);
    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(submissions, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);
    return res.status(201).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not save submission' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, dataDir: DATA_DIR });
});

app.use('/data/submissions', (_req, res) => {
  res.sendStatus(404);
});

app.use(express.static(ROOT));

app.listen(PORT, () => {
  console.log(`Listening on ${PORT}`);
  console.log(`data: ${DATA_DIR}`);
});