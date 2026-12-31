// Run a real Express server on an ephemeral loopback port with isolated data.
// Both revisions see the same assets, dependencies and generated point files.
const { execFileSync, fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const root = join(__dirname, '..');
const original = '04d31af66424382351044954a1ceb76fb342be48';
const maps = fs.readdirSync(join(root, 'map'));
const season = 'UNTAR';

function seed(dir) {
  const pointsDir = join(dir, 'data/seasons', season);
  const submissionsDir = join(dir, 'data/submissions', season);
  fs.mkdirSync(pointsDir, { recursive: true });
  fs.mkdirSync(submissionsDir, { recursive: true });
  for (const map of maps) {
    const { icons } = require(join(root, 'map', map, 'mapdata.json'));
    const image = 'data:image/webp;base64,' + fs.readFileSync(join(root, 'map', map, map + '.webp'), 'base64');
    const points = Array.from({ length: 24 }, (_, i) => ({
      id: String(i + 1), x: 200 + i * 50, y: 500, floor: 'floor-1',
      iconType: icons[i % icons.length], details: 'Пример ' + i, image
    }));
    fs.writeFileSync(join(pointsDir, map + '-points.json'), JSON.stringify({ map, season, points }, null, 2));
    if (map === 'таможня') {
      fs.writeFileSync(join(submissionsDir, map + '-submissions.json'), JSON.stringify(points, null, 2));
    }
  }
}

async function start({ baseline = false, populated = false } = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'kordmap-'));
  let child;
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      child.kill();
      await once(child, 'exit');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  try {
    for (const name of ['map', 'icons', 'node_modules', ...fs.readdirSync(root).filter(n => /\.(woff|jpg|webp|ico)$/.test(n))]) {
      fs.symlinkSync(join(root, name), join(dir, name));
    }
    if (baseline) {
      for (const name of ['server.js', 'index.html']) {
        const source = execFileSync('git', ['show', original + ':' + name], { cwd: root });
        fs.writeFileSync(join(dir, name), source);
      }
    } else {
      for (const name of ['server.js', 'point-views.js', 'store-worker.js', 'index.html']) {
        fs.copyFileSync(join(root, name), join(dir, name));
      }
    }
    if (populated) seed(dir);
    child = fork(__filename, [], {
      cwd: dir, env: { ...process.env, EDITOR_PASSWORD: 'testonly' }
    });
    const port = await new Promise((resolve, reject) => {
      child.once('message', resolve);
      child.once('error', reject);
      child.once('exit', () => reject(new Error('Server exited before listening')));
    });
    return { dir, port, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

if (require.main === module) {
  const express = require('express');
  const listen = express.application.listen;
  express.application.listen = function () {
    return listen.call(this, 0, '127.0.0.1', function () {
      process.send(this.address().port);
    });
  };
  require(join(process.cwd(), 'server.js'));
}

module.exports = { start, maps };
