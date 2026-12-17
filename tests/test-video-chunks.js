'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const notFoundHtml = fs.readFileSync(path.join(root, '404.html'), 'utf8');
const cloudV3 = fs.readFileSync(path.join(root, 'drex-cloud.v3.js'), 'utf8');

assert.equal(notFoundHtml, html, '404.html must remain byte-for-byte in parity with index.html');
for (const marker of [
  'DREX_DUBBING_API_URL',
  'drex-dubbing.js',
  'DrexDubbing',
  'video.dubbing',
  'dubbing-composer',
  'badgeHtml'
]) {
  assert(!html.includes(marker), `HTML must not retain dubbing integration marker: ${marker}`);
}
assert(!html.includes('7p4n6r3fpwstw7htcsegogn3ey0bvzln.lambda-url.us-east-1.on.aws'), 'HTML must not expose the dubbing Lambda endpoint');
for (const marker of ['authoritativeDubbingPaths', 'protectedDubbingPath', 'staleDubbingDescendant', 'Dubbing']) {
  assert(!cloudV3.includes(marker), `v3 cloud adapter must not retain dubbing-specific behavior: ${marker}`);
}
assert(!fs.existsSync(path.join(root, 'drex-dubbing.js')), 'standalone dubbing client must be removed');
assert(!fs.existsSync(path.join(root, 'lambda-drex-dubbing')), 'dubbing Lambda source directory must be removed');

const chunkCharsMatch = html.match(/const VIDEO_POSTS_CHUNK_CHARS=(\d+)\*1024;/);
assert(chunkCharsMatch, 'video chunk size constant must remain present');
const chunkChars = Number(chunkCharsMatch[1]) * 1024;

// Límites: gratis 15 min, Drex+ 1 hora, archivo hasta 1 GB.
assert(html.includes('VIDEO_POSTS_MAX_DURATION_S=3600'), 'Drex+ video duration must be 1 hour');
assert(html.includes('VIDEO_POSTS_FREE_MAX_DURATION_S=900'), 'free video duration must be 15 minutes');
assert(html.includes('VIDEO_POSTS_ABS_MAX_BYTES=1024*1024*1024'), 'video file maximum must be 1 GB');
assert(html.includes('DrexPlus.hasAccess("limits")?3600:900'), 'plan gate must be 3600s Plus / 900s free');
assert(html.includes('máx. 1 h y 1 GB'), 'UI must communicate the Drex+ maximum');
assert(html.includes('máx. 15 min y 1 GB'), 'UI must communicate the free maximum');
// Cartel de anuncio al entrar.
for (const marker of ['drex-long-video-banner', 'Presentamos los vídeos de una hora',
  'Más visualizaciones', 'Más público', 'Más recomendación en Drex', 'drex_long_video_banner_v1_']) {
  assert(html.includes(marker), `long-video banner marker missing: ${marker}`);
}

const helpersStart = html.indexOf('function _videoChunkBytes(');
const helpersEnd = html.indexOf('function writeNoteImagesToDb(', helpersStart);
assert(helpersStart >= 0 && helpersEnd > helpersStart, 'video blob helpers must remain present');
const helpersSource = html.slice(helpersStart, helpersEnd);

// FileReader mínimo para Node: lee el Blob como data URL.
class FakeFileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
      if (this.onload) this.onload();
    }, (err) => { if (this.onerror) this.onerror(err); });
  }
}
const makeHelpers = (cloudStub) => new Function(
  'DrexCloud', 'VIDEO_POSTS_CHUNK_CHARS', 'FileReader',
  `${helpersSource}; return { writeVideoBlobToDb, assembleVideoBlobFromChunks, _videoChunkBytes };`
)(cloudStub, chunkChars, FakeFileReader);

const original = Buffer.alloc(700000);
for (let i = 0; i < original.length; i += 1) original[i] = (i * 31) % 256;

(async () => {
  const stored = {};
  let removed = 0;
  const progress = [];
  const cloudStub = {
    database() {
      return {
        ref(value) {
          assert.equal(value, 'noteVideos/post-1');
          return {
            remove() { removed += 1; for (const k of Object.keys(stored)) delete stored[k]; return Promise.resolve(); },
            update(group, options) {
              assert.deepEqual(options, { skipOrphanCleanup: true });
              Object.assign(stored, group);
              return Promise.resolve();
            }
          };
        }
      };
    }
  };
  const { writeVideoBlobToDb, assembleVideoBlobFromChunks, _videoChunkBytes } = makeHelpers(cloudStub);
  const blob = new Blob([original], { type: 'video/mp4' });
  const chunkCount = await writeVideoBlobToDb('post-1', blob, 'video/mp4', (p) => progress.push(p));
  assert(chunkCount > 1, 'test video must span multiple chunks');
  assert.equal(chunkCount, Math.ceil(original.length / _videoChunkBytes()));
  assert.equal(Object.keys(stored).length, chunkCount);
  assert(stored.chunk_00000.startsWith('data:video/mp4;base64,'), 'first chunk must preserve the data URL header');
  for (const chunk of Object.values(stored)) {
    assert(chunk.length <= chunkChars, 'chunks must fit the configured storage limit');
  }
  assert.equal(progress[progress.length - 1], 1, 'upload progress must reach 100%');
  const assembled = assembleVideoBlobFromChunks(stored);
  assert(assembled && assembled.mime === 'video/mp4');
  const roundTrip = Buffer.from(await assembled.blob.arrayBuffer());
  assert.equal(roundTrip.compare(original), 0, 'chunks must reconstruct the exact original video bytes');

  // Fallo a mitad de subida: se borra el subárbol completo (rollback).
  let updates = 0;
  let rollbacks = 0;
  const failingStub = {
    database() {
      return {
        ref() {
          return {
            remove() { rollbacks += 1; return Promise.resolve(); },
            update() {
              updates += 1;
              if (updates === 2) return Promise.reject(new Error('boom'));
              return Promise.resolve();
            }
          };
        }
      };
    }
  };
  const failing = makeHelpers(failingStub);
  const bigBlob = new Blob([Buffer.alloc(_videoChunkBytes() * 30)], { type: 'video/mp4' });
  await assert.rejects(failing.writeVideoBlobToDb('post-2', bigBlob, 'video/mp4'), /boom/);
  assert.equal(rollbacks, 2, 'failed upload must clear old chunks and roll back partial chunks');

  assert(html.includes('note.video={mime:mime,duration:Math.round(duration),size:size,chunks:chunkCount,thumb:thumb||""}'),
    'video metadata must retain mime, duration, size, chunk count, and thumbnail');
  assert(html.includes('writeVideoBlobToDb(reservedVideoRef.key,blob,mime'),
    'video posts must persist chunks by parts before publishing');
  assert(html.includes('onclick="openVideoModal(\'${safeId}\')"'), 'video cards must still open the normal video player');
  const playbackStart = html.indexOf('function openVideoModal(noteId)');
  const playbackEnd = html.indexOf('function closeVideoModal()', playbackStart);
  assert(playbackStart >= 0 && playbackEnd > playbackStart, 'normal video player entry points must remain present');
  const playbackSource = html.slice(playbackStart, playbackEnd);
  assert(playbackSource.includes('ref("noteVideos/"+noteId)'), 'player must continue reading saved video chunks');
  assert(playbackSource.includes('assembleVideoBlobFromChunks(obj)'), 'player must assemble chunks into a Blob');
  assert(playbackSource.includes('startPlayback(assembled.blob)'), 'player must play the assembled Blob');
  console.log('PASS: 1h/1GB limits (15 min free), chunked upload round-trip with rollback, Blob playback, banner, 404/index parity; dubbing absent.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
