// Run with: NODE_PATH=/path/to/node_modules node tests/test-new-post-composer-browser.js
// Requires puppeteer-core and a local Chromium; all external network requests are blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const target = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!target.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(target, (err, bytes) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream' });
    res.end(bytes);
  });
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    await page.setRequestInterception(true);
    page.on('request', req => req.url().startsWith(base + '/') || req.url().startsWith('data:') || req.url().startsWith('blob:') ? req.continue() : req.abort());
    await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof creatorHubSelectFormat === 'function' && !!window.DrexDubbing, { timeout: 10000 });
    const result = await page.evaluate(async () => {
      // The isolated test has no user account or access to a backend.
      const fakeRef = { once: () => Promise.resolve({ val: () => null, forEach: () => {} }), limitToLast: () => fakeRef };
      DrexCloud.auth = () => ({ currentUser: null });
      DrexCloud.database = () => ({ ref: () => fakeRef });
      const section = document.getElementById('video-preview-fullscreen');
      const player = document.getElementById('video-preview-player');
      const composer = document.getElementById('note-creation-fullscreen');
      const legend = document.querySelector('#drex-dubbing-composer legend');
      const root = document.getElementById('drex-dubbing-composer');
      let legendMutations = 0;
      const observer = new MutationObserver(records => { legendMutations += records.length; });
      observer.observe(legend, { childList: true, subtree: true });
      const pause = () => new Promise(resolve => setTimeout(resolve, 30));
      let opened = 0;
      const start = performance.now();
      for (let i = 0; i < 10; i++) {
        creatorHubSelectFormat('post');
        await pause();
        if (composer.classList.contains('active') && getComputedStyle(composer).visibility === 'visible') opened++;
        composer.classList.remove('active');
        await pause();
      }
      const elapsed = performance.now() - start;
      const beforeSame = legendMutations;
      section.classList.add('hidden');
      await pause();
      const sameTextWrites = legendMutations - beforeSame;
      player.setAttribute('src', '/fake-video.mp4');
      section.classList.remove('hidden');
      await pause();
      const withVideoVisible = !root.hidden;
      section.classList.add('hidden');
      await pause();
      const withoutVideoHidden = root.hidden;
      player.removeAttribute('src');
      player.load();
      await pause();
      const missingSrcHidden = root.hidden;
      document.documentElement.lang = 'es';
      section.classList.add('hidden');
      await pause();
      const spanish = legend.textContent;
      document.documentElement.lang = 'en';
      section.classList.remove('hidden');
      await pause();
      const english = legend.textContent;
      observer.disconnect();
      return { opened, elapsed, sameTextWrites, withVideoVisible, withoutVideoHidden, missingSrcHidden, spanish, english };
    });
    assert.equal(result.opened, 10, 'composer must open on every attempt');
    assert.ok(result.elapsed < 4000, 'opening the editor must not freeze the event loop');
    assert.equal(result.sameTextWrites, 0, 'identical legend text must not replace its DOM node');
    assert.equal(result.withVideoVisible, true, 'dubbing controls must be visible when a preview is available');
    assert.equal(result.withoutVideoHidden, true, 'dubbing controls must hide with the preview');
    assert.equal(result.missingSrcHidden, true, 'dubbing controls must stay hidden when the preview source is cleared');
    assert.equal(result.spanish, 'Idiomas del doblaje');
    assert.equal(result.english, 'Dubbing languages');
    console.log('PASS New Post opens repeatedly and dubbing controls synchronize:', JSON.stringify(result));
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
