// One writer per server. Keep each read/modify/rename sequence synchronous here
// so concurrent submissions cannot overwrite each other, or block HTTP handling.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function writeJson(file, data) {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2));
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

// Index the actual UTF-8 bytes, not JS character positions. Only replace
// literal raster data URLs. Imports with other encodings keep their image.
function indexPoints({ file, season, map }) {
  const source = fs.readFileSync(file);
  const { points } = JSON.parse(source);
  if (!Array.isArray(points)) throw new Error('Point store is invalid');

  const icons = new Set();
  const images = new Map();
  let cursor = 0;
  for (const point of points) {
    if (point.iconType) icons.add(point.iconType);
    const { image } = point;
    if (typeof image !== 'string') continue;
    const prefix = /^data:(image\/(?:jpeg|png|gif|webp));base64,/i.exec(image);
    if (!prefix || /[^A-Za-z0-9+/=]/.test(image.slice(prefix[0].length))) continue;

    const start = source.indexOf(image, cursor);
    if (start < 0) continue;
    cursor = start + image.length;
    const key = crypto.hash('sha256', image);
    images.set(key, {
      type: prefix[1], offset: start, length: image.length
    });
    point.image = '/api/point-image?' + new URLSearchParams({ season, map, key });
  }
  return {
    preview: { count: points.length, icons: [...icons].sort() },
    markers: JSON.stringify({ map, season, points }),
    images
  };
}

function approve({ season, map, id, omitAuthor, pointsFile }, submissions, index) {
  let data = readJson(pointsFile);
  if (data === undefined && season === 'Kord Breach') {
    data = readJson(path.join(workerData, map + '-points.json'));
  }
  const points = data === undefined ? [] : data?.points;
  if (!Array.isArray(points)) throw new Error('Point store is invalid');

  // Retrying after the first rename must not duplicate a point.
  const existing = points.find(point => String(point.id) === id);
  const submission = index >= 0 ? submissions[index] : existing;
  if (!submission) return null;
  const point = existing || {
    id, floor: submission.floor, x: submission.x, y: submission.y,
    iconType: submission.iconType, details: submission.details || '', image: submission.image || null
  };
  if (omitAuthor) delete point.author;
  else if (typeof submission.author === 'string' && submission.author.trim()) {
    point.author = submission.author.trim();
  }
  if (!existing) points.push(point);
  writeJson(pointsFile, { map, season, points });
  return { ok: true, point };
}

function handle(action, args) {
  const { season, map, id, pointsFile } = args;
  if (action === 'index') return indexPoints(args);
  if (action === 'save') {
    writeJson(pointsFile, { map, season, points: args.points });
    return;
  }

  const file = path.join(workerData, 'submissions', season, map + '-submissions.json');
  const submissions = readJson(file, []);
  if (!Array.isArray(submissions)) throw new Error('Submission store is invalid');
  if (action === 'list') return JSON.stringify({ map, season, submissions });
  if (action === 'deduplicate') {
    const seen = new Set();
    const uniqueSubmissions = submissions.filter(submission => {
      const signature = JSON.stringify([
        submission.iconType,
        submission.details ?? '',
        submission.image ?? null
      ]);
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });
    const removedCount = submissions.length - uniqueSubmissions.length;
    if (removedCount > 0) writeJson(file, uniqueSubmissions);
    return { ok: true, removedCount };
  }

  const index = submissions.findIndex(item => String(item.id) === id);
  let result;
  if (action === 'create') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    submissions.push(args.submission);
    result = { ok: true };
  } else if (action === 'approve') {
    result = approve(args, submissions, index);
    if (index < 0) return result;
    submissions.splice(index, 1);
  } else if (index < 0) {
    return null;
  } else if (action === 'update') {
    const submission = Object.assign(submissions[index], args.fields);
    result = { ok: true, submission };
  } else if (action === 'delete') {
    submissions.splice(index, 1);
    result = { ok: true };
  } else {
    throw new Error('Unknown store operation');
  }
  writeJson(file, submissions);
  return result;
}

parentPort.on('message', ({ requestId, action, args }) => {
  try {
    parentPort.postMessage({ requestId, result: handle(action, args) });
  } catch (error) {
    parentPort.postMessage({ requestId, error });
  }
});
