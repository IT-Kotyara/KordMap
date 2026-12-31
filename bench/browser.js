// Run against a local copy with the benchmark fixture. See bench/README.md.
const { start } = require('./fixture');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function visit(browser, port, baseline, first) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 40, downloadThroughput: 50e6 / 8, uploadThroughput: 10e6 / 8
  });
  await page.goto('http://127.0.0.1:' + port);
  await page.waitForSelector('.season-option');
  await page.waitForLoadState('networkidle');
  const begin = () => page.evaluate(() => {
    performance.clearResourceTimings();
    window.started = performance.now();
  });
  const result = () => page.evaluate(() => {
    const resources = performance.getEntriesByType('resource');
    const api = resources.filter(r => r.name.includes('/api/'));
    return {
      ms: Math.round(performance.now() - window.started),
      requests: api.length,
      bytes: api.reduce((sum, r) => sum + r.encodedBodySize, 0),
      transferred: api.reduce((sum, r) => sum + r.transferSize, 0)
    };
  });

  await begin();
  await page.locator('.season-continue').click();
  await page.waitForFunction(() => document.querySelectorAll('.map-card-name').length === 12);
  assert(await page.locator('.map-card-name').evaluateAll(names => names.every(n => n.textContent.endsWith('(24)'))));
  const selector = await result();

  await page.waitForFunction(() => document.querySelectorAll('.map-card.has-bg').length === 12 &&
    [...document.querySelectorAll('.map-card-icons img')].every(img => img.complete));
  const cardsReady = (await result()).ms;
  await begin();
  await page.locator('.map-card').first().click();
  await page.waitForFunction(() => document.querySelectorAll('#points-layer .map-point').length === 24);
  const map = await result();

  await begin();
  await page.locator('#points-layer .map-point').first().dispatchEvent('click');
  await page.waitForFunction(() => {
    const img = document.querySelector('#viewer-content img');
    return img?.complete && img.naturalWidth > 0;
  });
  const photo = await result();
  assert.equal(selector.requests, baseline ? 12 : 1);
  assert.equal(map.requests, 1);
  assert.equal(photo.requests, baseline ? 0 : 1);
  if (!baseline && first) {
    // Check an editor logging in after a visitor opened the compact dataset.
    await page.locator('#viewer-content img').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#lightbox-img').naturalWidth > 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Backspace');
    await page.locator('#editor-password').fill('testonly');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#editor-controls').inert);
    assert(await page.evaluate(() => pointsData.length === 24 &&
      pointsData.every(p => p.image.startsWith('data:image/webp;base64,'))));
    assert(await page.evaluate(() => persistPoints()));
  }
  assert.deepEqual(errors, []);
  await page.close();
  return { selector, cardsReady, map, photo };
}

(async () => {
  const browser = await chromium.launch();
  try {
    console.log(browser.version());
    for (const baseline of [true, false]) {
      const server = await start({ baseline, populated: true });
      try {
        console.log(baseline ? 'Original' : 'Patched');
        for (let i = 0; i < Number(process.argv[2] || 5); i++) {
          console.log(JSON.stringify(await visit(browser, server.port, baseline, i === 0)));
        }
      } finally {
        await server.stop();
      }
    }
  } finally {
    await browser.close();
  }
})();
