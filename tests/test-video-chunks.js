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
const splitStart = html.indexOf('function splitDataUrlIntoChunks(');
const writeStart = html.indexOf('function writeVideoChunksToDb(', splitStart);
const writeEnd = html.indexOf('function writeNoteImagesToDb(', writeStart);
assert(splitStart >= 0 && writeStart > splitStart && writeEnd > writeStart, 'video chunk helpers must remain present');
const splitSource = html.slice(splitStart, writeStart);
const writeSource = html.slice(writeStart, writeEnd);
const splitDataUrlIntoChunks = new Function(
  'VIDEO_POSTS_CHUNK_CHARS',
  `${splitSource}; return splitDataUrlIntoChunks;`
)(chunkChars);

const original = Buffer.alloc(350000);
for (let i = 0; i < original.length; i += 1) original[i] = (i * 31) % 256;
const dataUrl = `data:video/mp4;base64,${original.toString('base64')}`;
const chunks = splitDataUrlIntoChunks(dataUrl);
assert(chunks.length > 1, 'test video must span multiple chunks');
assert(chunks[0].startsWith('data:video/mp4;base64,'), 'first chunk must preserve the data URL header');
const payloadChunks = chunks.map((chunk, index) => index === 0 ? chunk.split(',', 2)[1] : chunk);
for (const chunk of payloadChunks) {
  assert.equal(chunk.length % 4, 0, 'base64 chunks must end on 4-character boundaries');
}
for (const chunk of chunks) assert(chunk.length <= chunkChars, 'chunks must fit the configured storage limit');
assert.equal(Buffer.from(payloadChunks.join(''), 'base64').compare(original), 0, 'chunks must reconstruct the exact original video bytes');

let writePath;
let writtenChunks;
let writeOptions;
const cloudStub = {
  database() {
    return {
      ref(value) {
        writePath = value;
        return {
          set(valueToWrite, options) {
            writtenChunks = valueToWrite;
            writeOptions = options;
            return Promise.resolve();
          }
        };
      }
    };
  }
};
const writeVideoChunksToDb = new Function('DrexCloud', `${writeSource}; return writeVideoChunksToDb;`)(cloudStub);
(async () => {
  await writeVideoChunksToDb('post-1', chunks);
  assert.equal(writePath, 'noteVideos/post-1', 'original video chunks must remain stored under noteVideos');
  assert.deepEqual(Object.keys(writtenChunks), chunks.map((_, i) => `chunk_${String(i).padStart(5, '0')}`));
  assert.deepEqual(Object.values(writtenChunks), chunks, 'stored chunks must preserve original ordering and content');
  assert.deepEqual(writeOptions, { rollbackOnFailure: true }, 'partial video chunk writes must retain rollback behavior');

  assert(html.includes('note.video={mime:mime,duration:Math.round(duration),size:size,chunks:chunks.length,thumb:thumb||""}'),
    'video metadata must retain mime, duration, size, chunk count, and thumbnail');
  assert(html.includes('writeVideoChunksToDb(reservedVideoRef.key,chunks)'), 'video posts must still persist their original chunks before publishing');
  assert(html.includes('onclick="openVideoModal(\'${safeId}\')"'), 'video cards must still open the normal video player');
  const playbackStart = html.indexOf('function openVideoModal(noteId)');
  const playbackEnd = html.indexOf('function closeVideoModal()', playbackStart);
  assert(playbackStart >= 0 && playbackEnd > playbackStart, 'normal video player entry points must remain present');
  const playbackSource = html.slice(playbackStart, playbackEnd);
  assert(playbackSource.includes('ref("noteVideos/"+noteId)'), 'player must continue reading saved video chunks');
  assert(playbackSource.includes('/^chunk_\\d+$/.test(k)') && playbackSource.includes('.sort()'), 'player must sort chunk keys before reassembly');
  assert(playbackSource.includes('keys.map(k=>String(obj[k]||"")).join("")'), 'player must reassemble the original ordered data URL');
  assert(playbackSource.includes('startPlayback(dataUrl)'), 'player must pass the reassembled original video to playback');

  assert(html.includes('VIDEO_POSTS_ABS_MAX_BYTES=256*1024*1024'), 'client must retain its 256 MiB video maximum');
  assert(html.includes('máx. 256 MiB'), 'UI must continue communicating the backend maximum');
  console.log('PASS: video chunks round-trip, persist with rollback, and remain playable; metadata and 404/index parity preserved; dubbing integration absent.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
