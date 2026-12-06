// Run with: NODE_PATH=/path/to/node_modules node tests/new-post-composer-browser.js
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
    await page.waitForFunction(() => typeof creatorHubSelectFormat === 'function', { timeout: 10000 });
    const result = await page.evaluate(async () => {
      const section = document.getElementById('video-preview-fullscreen');
      const player = document.getElementById('video-preview-player');
      const composer = document.getElementById('note-creation-fullscreen');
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
      const previewPlayerAvailable = !!section && player instanceof HTMLVideoElement && player.controls;
      player.setAttribute('src', '/fake-video.mp4');
      const previewSourceAssignable = player.getAttribute('src') === '/fake-video.mp4';
      player.removeAttribute('src');
      player.load();
      const previewSourceClearable = !player.hasAttribute('src');
      return { opened, elapsed, previewPlayerAvailable, previewSourceAssignable, previewSourceClearable };
    });
    assert.equal(result.opened, 10, 'composer must open on every attempt');
    assert.ok(result.elapsed < 4000, 'opening the editor must not freeze the event loop');
    assert.equal(result.previewPlayerAvailable, true, 'the native video preview player must remain available');
    assert.equal(result.previewSourceAssignable, true, 'the video preview must accept its source');
    assert.equal(result.previewSourceClearable, true, 'the video preview source must remain removable');
    console.log('PASS New Post opens repeatedly and the original video preview remains available:', JSON.stringify(result));
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
