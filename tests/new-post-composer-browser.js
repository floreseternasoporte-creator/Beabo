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
    await page.setViewport({ width: 320, height: 800, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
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
    await page.evaluate(() => {
      document.getElementById('splash-screen')?.style.setProperty('display', 'none', 'important');
      creatorHubSelectFormat('post');
    });
    await page.type('#note-content-fullscreen', 'Un <detalle> del borrador');
    const preview = await page.evaluate(() => {
      document.getElementById('note-audience-selector').value = 'private';
      selectNoteFlair('arte');
      const photo = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPUN97BAANMDEgANwcAN48BIoe4oQcAAAAASUVORK5CYII='), ch => ch.charCodeAt(0));
      notePostImageFiles.push(new File([photo], 'foto.png', {type:'image/png'}));
      document.getElementById('note-image-alt').value = 'Mi foto de prueba';
      const trigger = document.getElementById('drex-post-preview-trigger');
      trigger.click();
      const dialog = document.getElementById('drex-post-preview');
      const line = document.getElementById('drex-preview-text');
      const img = document.querySelector('#drex-preview-attachments img');
      return {
        opened: dialog.open && !trigger.hidden, text: line.textContent, markup: line.children.length,
        audience: document.getElementById('drex-preview-audience').textContent,
        selected: document.getElementById('note-audience-selector').selectedOptions[0].textContent,
        tag: document.getElementById('drex-preview-tag').textContent, alt: img?.alt,
        contained: dialog.getBoundingClientRect().width <= innerWidth,
        bottom: Math.abs(dialog.getBoundingClientRect().bottom - innerHeight) < 2,
        headerActions: dialog.querySelectorAll('header button').length,
        edit: dialog.querySelector('footer button').textContent,

      };
    });
    assert.equal(preview.opened, true);
    assert.equal(preview.contained, true);
    assert.equal(preview.bottom, true);
    assert.equal(preview.headerActions, 0);
    assert.match(preview.edit, /Volver a editar|Back to editing/);
    await page.evaluate(() => {
      const input = document.getElementById('note-content-fullscreen');
      input.value += ' actualizado';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    });
    await page.waitForFunction(() => document.getElementById('drex-preview-text').textContent.endsWith(' actualizado'));

    assert.equal(preview.text, 'Un <detalle> del borrador');
    assert.equal(preview.markup, 0, 'drafts are rendered as plain text');
    assert.equal(preview.audience, preview.selected);
    assert.match(preview.tag, /arte|art/i);
    assert.equal(preview.alt, 'Mi foto de prueba');
    await page.waitForFunction(() => document.querySelector('#drex-preview-attachments img')?.naturalWidth === 4);
    await page.click('#drex-post-preview-close');
    await page.waitForFunction(() => !document.getElementById('drex-post-preview').open && document.querySelectorAll('#drex-preview-attachments img').length === 0);
    const kept = await page.evaluate(() => ({
      value: document.getElementById('note-content-fullscreen').value,
      files: notePostImageFiles.length,
      focus: document.activeElement?.id,
      active: document.getElementById('note-creation-fullscreen').classList.contains('active'),
    }));
    assert.deepEqual(kept, {value:'Un <detalle> del borrador actualizado',files:1,focus:'drex-post-preview-trigger',active:true});
    await page.evaluate(() => {
      removeImageFullscreen();
      setNotePostGif('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
    });
    await page.click('#drex-post-preview-trigger');
    await page.waitForFunction(() => {
      const img = document.querySelector('#drex-preview-attachments img');
      return img?.complete && img.naturalWidth === 1 && img.src.startsWith('data:image/gif');
    });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('drex-post-preview').open && document.querySelectorAll('#drex-preview-attachments img').length === 0);
    // A 32x32, three-frame VP8 WebM fixture, generated for this test.
    const clip = 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIvEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIZ7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAcsAAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIBPx5aaZPW4ycgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QF9eEA4JCwgSC6gSCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIBPx5aaZPW4xnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjMwMDAwMDAwMAAfQ7Z18eeBAKO+gQAAgNACAJ0BKiAAIAAARwiFhYiFhIgCAgJ1qgP4AgghaB6A/v8GUH/0cb9HG/Rxv/Rxv/sHf0Hf0Hf6cACjlYEAZACxAQAFEKwAGAAYWC/0AAhwAKOVgQDIALEBAAUQrAAYABhYL/QACHAAHFO7a5G7j7OBALeK94EB8YIBo/CBAw==';
    await page.evaluate(b64 => {
      removeImageFullscreen();
      notePostVideoFile = new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'clip.webm', {type:'video/webm'});
      renderNoteVideoPreview();
    }, clip);
    await page.click('#drex-post-preview-trigger');
    await page.waitForFunction(() => {
      const video = document.querySelector('#drex-preview-attachments video');
      return video?.paused && video.controls && video.playsInline && video.videoWidth === 32;
    });
    const played = await page.evaluate(async () => {
      const video = document.querySelector('#drex-preview-attachments video');
      video.muted = true;
      await video.play();
      return !video.paused || video.ended;
    });
    assert.equal(played,true);
    await page.click('#drex-post-preview-close');
    await page.waitForFunction(() => !document.querySelector('#drex-preview-attachments video'));
    console.log('PASS actual typing, live text updates, photo, GIF and playable local video inside the mobile preview sheet.');
    console.log('PASS draft preview shows text, photo, visibility and tag without mutating the editor.');
    console.log('PASS New Post opens repeatedly and the original video preview remains available:', JSON.stringify(result));
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
