const fs = require('node:fs/promises');
const { hash } = require('node:crypto');
const path = require('node:path');

// Check the mounted files on each request so manual imports, legacy overrides
// and atomic replacements are visible without a restart or a TTL.
function version(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

async function sourceFile(file) {
  try {
    const stat = await fs.stat(file, { bigint: true });
    return { file, version: version(stat) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

module.exports = function pointViews(dataDir, store) {
  const cache = new Map();
  async function source(season, map) {
    const name = map + '-points.json';
    const current = await sourceFile(path.join(dataDir, 'seasons', season, name));
    if (current || season !== 'Kord Breach') return current;
    return sourceFile(path.join(dataDir, name));
  }

  async function get(season, map) {
    const location = await source(season, map);
    if (!location) return {
      preview: { count: 0, icons: [] },
      markers: JSON.stringify({ map, season, points: [] }), images: new Map()
    };
    const { file } = location;
    const previous = cache.get(file);
    cache.delete(file);
    if (previous?.version === location.version) {
      cache.set(file, previous);
      return previous.promise;
    }
    // Share a single cold parse across simultaneous selector and map requests.
    const promise = store('index', { file, season, map })
      .then(index => ({ ...location, ...index }));
    cache.set(file, { version: location.version, promise });
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    try {
      const index = await promise;
      // Avoid retaining large inline imports that could not be indexed.
      if (index.markers.length > 512 * 1024 && cache.get(file)?.promise === promise) cache.delete(file);
      return index;
    } catch (error) {
      if (cache.get(file)?.promise === promise) cache.delete(file);
      throw error;
    }
  }

  async function image(season, map, key) {
    const index = await get(season, map);
    const entry = index.images.get(key);
    if (!entry) return null;
    const handle = await fs.open(index.file, 'r');
    try {
      // Only read server-indexed byte ranges from the exact version we parsed.
      if (version(await handle.stat({ bigint: true })) !== index.version) return null;
      const buffer = Buffer.alloc(entry.length);
      let read = 0;
      while (read < entry.length) {
        const { bytesRead } = await handle.read(buffer, read, entry.length - read, entry.offset + read);
        if (!bytesRead) return null;
        read += bytesRead;
      }
      if (hash('sha256', buffer) !== key) return null;
      const encoded = buffer.toString('ascii', buffer.indexOf(',') + 1);
      return { type: entry.type, bytes: Buffer.from(encoded, 'base64') };
    } finally {
      await handle.close();
    }
  }

  return { source, get, image };
};
