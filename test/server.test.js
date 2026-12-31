const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { start, maps } = require('../bench/fixture');

const map = 'таможня';
const season = 'UNTAR';
const location = { season, map };
const query = new URLSearchParams(location);
const previews = '/api/map-previews?season=' + season;
const full = '/api/points?' + query;
const markers = full + '&view=markers';
const suggestions = '/api/submissions?' + query;
const point = {
  id: '1', iconType: 'Чертежи', floor: 'floor--1', x: 10, y: 20,
  details: 'Пример 📍', image: 'data:image/jpeg;base64,AQID/w=='
};

async function setup(t) {
  const { port, dir, stop } = await start();
  t.after(stop);
  const base = 'http://127.0.0.1:' + port;
  let token;
  async function request(url, { method, body, status = 200, editor = false } = {}) {
    const response = await fetch(base + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: {
        ...(editor && { Authorization: 'Bearer ' + token }),
        ...(body && { 'Content-Type': 'application/json' })
      },
      body: body && JSON.stringify(body)
    });
    assert.equal(response.status, status, url + ' returned ' + response.status);
    return response;
  }
  async function json(url, options) {
    return (await request(url, options)).json();
  }
  token = (await json('/api/login', { body: { password: 'testonly' } })).token;
  function save(points, status = 200) {
    return json('/api/save-points', { editor: true, body: { ...location, points }, status });
  }
  return { request, json, save, dir };
}

test('empty season shows all cards, invalid locations and private stores stay unavailable', async t => {
  const { json, request } = await setup(t);
  const cards = (await json(previews)).maps;
  assert.deepEqual(Object.keys(cards).sort(), maps);
  assert.deepEqual(cards[map], { count: 0, icons: [] });
  assert.deepEqual(await json(markers), { ...location, points: [] });
  for (const url of ['/api/map-previews?season=missing', '/api/points?season=UNTAR&map=../x',
    '/api/map-previews?season=../', '/api/points?season=UNTAR&map=x&map=y']) {
    await request(url, { status: 400 });
  }
  await request(suggestions, { status: 401 });
  await request('/api/save-points', { body: location, status: 401 });
  await request('/api/point-image?' + query + '&key=bad', { status: 404 });
  assert.match((await request('/map/таможня/таможня.webp')).headers.get('cache-control'), /max-age=3600/);
  assert.doesNotMatch((await request('/map/таможня/mapdata.json')).headers.get('cache-control'), /max-age=3600/);
});

test('previews omit details, markers load exact image bytes and editor exports remain self-contained', async t => {
  const { json, request, save } = await setup(t);
  const points = [
    point, { ...point, id: '2', image: 'data:image/png;base64,AAE=' },
    { ...point, id: '3', iconType: 'А', image: null },
    { ...point, id: '4', image: 'https://example.org/ref.png' }
  ];
  const { path } = await save(points);
  assert.deepEqual((await json(previews)).maps[map], { count: 4, icons: ['А', 'Чертежи'] });
  const result = await json(markers);
  assert.equal(result.points.length, 4);
  for (const i of [0, 1]) {
    const { image } = result.points[i];
    assert.match(image, /^\/api\/point-image\?/);
    const response = await request(image);
    assert.equal(response.headers.get('content-type'), i ? 'image/png' : 'image/jpeg');
    assert.match(response.headers.get('cache-control'), /immutable/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(points[i].image.split(',')[1], 'base64'));
    assert.deepEqual(result.points[i], { ...points[i], image });
  }
  assert.deepEqual(result.points.slice(2), points.slice(2));
  await save(result.points, 400);
  assert.deepEqual(await json(full), { ...location, points });
  assert.deepEqual(await json(path), { ...location, points });
  const etag = (await request(markers)).headers.get('etag');
  assert(etag);
  await save([]);
  assert.notEqual((await request(markers)).headers.get('etag'), etag);
  assert.equal((await json(previews)).maps[map].count, 0);
  await request(result.points[0].image, { status: 404 });
});

test('Kord Breach falls back to legacy files, then follows manual imports and replacements', async t => {
  const { dir, json } = await setup(t);
  const legacy = join(dir, 'data', map + '-points.json');
  const current = join(dir, 'data/seasons/Kord Breach', map + '-points.json');
  await fs.writeFile(legacy, JSON.stringify({ map, points: [point] }));
  const url = markers.replace('UNTAR', 'Kord+Breach');
  assert.equal((await json(url)).points.length, 1);
  assert.equal((await json(markers)).points.length, 0);
  assert.equal((await json(previews.replace('UNTAR', 'Kord+Breach'))).maps[map].count, 1);
  await fs.writeFile(current, '{"points":[]}');
  assert.equal((await json(url)).points.length, 0);
  const escaped = JSON.stringify({ points: [point] }).replace('image/jpeg', 'image\\/jpeg');
  await fs.writeFile(current, escaped);
  assert.deepEqual((await json(url)).points, [point]);
  await fs.writeFile(current + '.tmp', escaped.replace('Пример', 'Привет'));
  await fs.rename(current + '.tmp', current);
  assert.equal((await json(url)).points[0].details, 'Привет 📍');
});

test('concurrent submissions, moves, approvals, retries and deletes preserve the other records', async t => {
  const { json, request, save } = await setup(t);
  await save([point]);
  await json(previews);
  await Promise.all(Array.from({ length: 12 }, (_, i) =>
    json('/api/submissions', { status: 201, body: { ...location, point: { ...point, x: i, author: ' Автор ' } } })));
  await request('/data/submissions/UNTAR/' + map + '-submissions.json', { status: 404 });
  const list = async () => (await json(suggestions, { editor: true })).submissions;
  const items = await list();
  assert.equal(new Set(items.map(item => item.x)).size, 12);
  assert.equal(new Set(items.map(item => item.id)).size, 12);
  const url = '/api/submissions/' + items[0].id;
  const body = { ...location, floor: 'floor--2', iconType: ' A ', details: 'Обновлено', x: 8, y: 12 };
  await request(url, { method: 'PUT', body, status: 401 });
  await request(url, { method: 'PUT', editor: true, body: { ...body, y: undefined }, status: 400 });
  const { submission } = await json(url, { method: 'PUT', editor: true, body });
  assert.equal(submission.image, point.image);
  assert.equal(submission.floor, 'floor--2');
  assert.equal(submission.iconType, 'A');
  const approve = item => json('/api/submissions/' + item.id + '/approve', {
    editor: true, body: { ...location, omitAuthor: item === items[0] }
  });
  const [first, second] = await Promise.all([approve(items[0]), approve(items[1]), approve(items[0]),
    request('/api/submissions/' + items[2].id, { method: 'DELETE', editor: true, body: location })]);
  assert.equal(first.point.author, undefined);
  assert.equal(second.point.author, 'Автор');
  assert.equal((await list()).length, 9);
  assert.equal((await json(previews)).maps[map].count, 3);
  assert.equal((await json(markers)).points.length, 3);
  const { points } = await json(full);
  assert.equal(points.find(item => item.id === items[0].id).image, point.image);
  await request(url, { method: 'DELETE', editor: true, body: location, status: 404 });
});

test('concurrent cold views share one index and a failed index can be retried', async t => {
  const { dir } = await setup(t);
  const file = join(dir, 'data/seasons', season, map + '-points.json');
  await fs.writeFile(file, '{}');
  let reads = 0;
  const views = require('../point-views')(join(dir, 'data'), async () => {
    reads++;
    if (reads === 1) throw new Error('test failure');
    return { markers: '[]' };
  });
  await assert.rejects(views.get(season, map), /test failure/);
  await Promise.all(Array.from({ length: 20 }, () => views.get(season, map)));
  assert.equal(reads, 2);
  await fs.writeFile(file, '{"points":[]}');
  await views.get(season, map);
  assert.equal(reads, 3);
});
