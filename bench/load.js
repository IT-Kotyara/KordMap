// Exercise the selector over loopback, without browser caches or network shaping.
const http = require('node:http');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { start, maps } = require('./fixture');

let port;

function request(path, agent, body, token) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const req = http.request({
      hostname: '127.0.0.1', port, path, agent, method: body ? 'PUT' : 'GET',
      headers: body ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } : {}
    }, res => {
      let bytes = 0;
      res.on('data', chunk => { bytes += chunk.length; });
      res.on('error', reject);
      res.on('end', () => {
        if (res.statusCode !== 200 || !bytes) return reject(new Error(path + ' HTTP ' + res.statusCode));
        resolve({ ms: performance.now() - start, bytes });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

function stats(values) {
  values.sort((a, b) => a - b);
  const percentile = p => Number(values[Math.ceil(values.length * p / 100) - 1].toFixed(2));
  return { n: values.length, p50: percentile(50), p95: percentile(95), p99: percentile(99) };
}

async function selectors(baseline) {
  const paths = baseline
    ? maps.map(map => '/api/points?' + new URLSearchParams({ season: 'UNTAR', map }))
    : ['/api/map-previews?season=UNTAR'];
  const agents = Array.from({ length: 8 }, () => new http.Agent({ keepAlive: true, maxSockets: 6 }));
  async function visit(agent) {
    const start = performance.now();
    const responses = await Promise.all(paths.map(path => request(path, agent)));
    return {
      ms: performance.now() - start,
      bytes: responses.reduce((sum, r) => sum + r.bytes, 0)
    };
  }
  const cold = await visit(agents[0]);
  const times = [];
  for (let i = 0; i < 15; i++) {
    const visits = await Promise.all(agents.map(visit));
    for (const v of visits) {
      assert.equal(v.bytes, cold.bytes);
      times.push(v.ms);
    }
  }
  for (const agent of agents) agent.destroy();
  console.log({ cold, warm: stats(times) });
}

async function edits() {
  const login = await fetch('http://127.0.0.1:' + port + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'testonly' })
  });
  const { token } = await login.json();
  assert(token);
  const probes = [];
  const seasons = [];
  const times = [];
  for (let i = 0; i < 120; i++) {
    const body = JSON.stringify({
      season: 'UNTAR', map: 'таможня', floor: 'floor-1', x: i, y: 1,
      iconType: 'Финансовая документация', details: 'Пример'
    });
    const edit = request('/api/submissions/1', http.globalAgent, body, token);
    await new Promise(resolve => setTimeout(resolve, 2));
    probes.push(request('/api/health', http.globalAgent));
    seasons.push(request('/api/seasons', http.globalAgent));
    times.push((await edit).ms);
  }
  console.log({
    edit: stats(times),
    health: stats((await Promise.all(probes)).map(r => r.ms)),
    seasons: stats((await Promise.all(seasons)).map(r => r.ms))
  });
}

(async () => {
  for (const baseline of [true, false]) {
    const server = await start({ baseline, populated: true });
    port = server.port;
    try {
      console.log(baseline ? 'Original' : 'Patched');
      await selectors(baseline);
      await edits();
    } finally {
      await server.stop();
    }
  }
})();
