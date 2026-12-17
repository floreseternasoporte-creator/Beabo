'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { __internals: I } = require(path.join(__dirname, '..', 'drex-cloud.js'));
const { __internals: I3 } = require(path.join(__dirname, '..', 'drex-cloud.v3.js'));

const TABLE = I.AWS_CONFIG.tableName;
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const writeStart = html.indexOf('function _videoChunkBytes(');
const writeEnd = html.indexOf('function writeNoteImagesToDb(', writeStart);
assert(writeStart >= 0 && writeEnd > writeStart, 'No se encontró writeVideoBlobToDb');
class FakeFileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
      if (this.onload) this.onload();
    }, (err) => { if (this.onerror) this.onerror(err); });
  }
}
const writeVideoBlobToDb = new Function(
  'DrexCloud', 'VIDEO_POSTS_CHUNK_CHARS', 'FileReader',
  `${html.slice(writeStart, writeEnd)}; return writeVideoBlobToDb;`
)({ database: () => ({ ref: (p) => new I.Ref(I.splitPath(p)) }) }, 300 * 1024, FakeFileReader);

function putRequest(sk) {
  return { PutRequest: { Item: { pk: 'noteVideos', sk, v: JSON.stringify('video-chunk') } } };
}
function itemKey(item) { return `${item.pk}\0${item.sk}`; }
function applyRequest(store, req) {
  if (req.PutRequest) {
    const item = req.PutRequest.Item;
    store.set(itemKey(item), { pk: item.pk, sk: item.sk, v: item.v });
  } else if (req.DeleteRequest) {
    const key = req.DeleteRequest.Key;
    store.delete(itemKey(key));
  }
}
function emptyUnprocessed() { return { UnprocessedItems: {} }; }

async function testUnprocessedRetriesArePerBatch() {
  const store = new Map();
  const seen = new Map();
  let calls = 0;
  I.setDocClient({
    batchWrite(params) {
      return { promise: async () => {
        calls += 1;
        const batch = params.RequestItems[TABLE];
        assert(batch.length <= 25, 'Cada solicitud BatchWrite debe respetar el límite de 25');
        const unprocessed = [];
        for (const req of batch) {
          const sk = req.PutRequest.Item.sk;
          const count = (seen.get(sk) || 0) + 1;
          seen.set(sk, count);
          const retriesBeforeSuccess = sk === 'video/chunk_00000' ? 3 : (sk === 'video/chunk_00025' ? 1 : 0);
          if (count <= retriesBeforeSuccess) unprocessed.push(req);
          else applyRequest(store, req);
        }
        return unprocessed.length ? { UnprocessedItems: { [TABLE]: unprocessed } } : emptyUnprocessed();
      } };
    }
  });
  const requests = Array.from({ length: 50 }, (_, i) => putRequest(`video/chunk_${String(i).padStart(5, '0')}`));
  await I.batchWriteAll(requests);
  assert.strictEqual(store.size, 50, 'Los elementos pendientes de ambos lotes deben persistirse');
  assert.strictEqual(seen.get('video/chunk_00000'), 4, 'El primer lote debe reintentar el mismo elemento hasta que se procese');
  assert.strictEqual(seen.get('video/chunk_00025'), 2, 'El contador de reintentos debe reiniciarse para el segundo lote');
  assert.strictEqual(calls, 6, 'Solo deben reenviarse los elementos que DynamoDB marcó como pendientes');
}

async function testSdkV3CopyRetriesUnprocessedItems() {
  const stored = new Set();
  let calls = 0;
  I3.setDocClient({
    batchWrite(params) {
      return { promise: async () => {
        calls += 1;
        const batch = params.RequestItems[TABLE];
        if (calls === 1) return { UnprocessedItems: { [TABLE]: batch } };
        batch.forEach((req) => stored.add(req.PutRequest.Item.sk));
        return emptyUnprocessed();
      } };
    }
  });
  await I3.batchWriteAll([putRequest('v3/chunk_00000')]);
  assert.strictEqual(calls, 2, 'La copia SDK v3 también debe reintentar los elementos pendientes');
  assert(stored.has('v3/chunk_00000'), 'La copia SDK v3 debe persistir el chunk tras el reintento');
}

async function testTransientThrottlingRetriesWholeIdempotentWrite() {
  const store = new Map();
  let calls = 0;
  I.setDocClient({
    batchWrite(params) {
      return { promise: async () => {
        calls += 1;
        if (calls === 2) {
          const err = new Error('simulated throughput throttling');
          err.code = 'ThrottlingException';
          throw err;
        }
        for (const req of params.RequestItems[TABLE]) applyRequest(store, req);
        return emptyUnprocessed();
      } };
    }
  });
  const requests = Array.from({ length: 26 }, (_, i) => putRequest(`transient/chunk_${String(i).padStart(5, '0')}`));
  await I.batchWriteAll(requests);
  assert.strictEqual(store.size, 26, 'El reintento tras throttling debe completar todas las escrituras');
  assert.strictEqual(calls, 4, 'El reintento de una operación transitoria puede repetir el lote previo de forma idempotente');
}

async function testPartialVideoUploadRollsBackExactChunkKeys() {
  const store = new Map();
  let calls = 0;
  const db = {
    query(params) {
      return { promise: async () => {
        const vals = params.ExpressionAttributeValues || {};
        const pk = vals[':pk'];
        const prefix = vals[':pfx'];
        const Items = Array.from(store.values()).filter((item) => item.pk === pk && (prefix === undefined || item.sk.startsWith(prefix)));
        return { Items };
      } };
    },
    batchWrite(params) {
      return { promise: async () => {
        calls += 1;
        if (calls === 2) {
          const err = new Error('simulated hard failure on the second upload batch');
          err.code = 'ValidationException';
          throw err;
        }
        for (const req of params.RequestItems[TABLE]) applyRequest(store, req);
        return emptyUnprocessed();
      } };
    }
  };
  I.setDocClient(db);
  const noteId = 'upload-rollback-test';
  // 30 trozos: primer lote de 25 OK, segundo lote falla, rollback borra todo.
  const chunkBytes = Math.floor((300 * 1024 - 64) / 4) * 3;
  const blob = new Blob([Buffer.alloc(chunkBytes * 30, 7)], { type: 'video/mp4' });
  await assert.rejects(
    writeVideoBlobToDb(noteId, blob, 'video/mp4'),
    (err) => err && err.code === 'ValidationException' && /second upload batch/.test(err.message)
  );
  assert.strictEqual(calls, 3, 'Tras el fallo, el rollback borra los trozos parciales en un lote');
  assert.strictEqual(store.size, 0, 'No deben quedar chunks huérfanos tras una carga fallida');
}

(async () => {
  await testUnprocessedRetriesArePerBatch();
  await testSdkV3CopyRetriesUnprocessedItems();
  await testTransientThrottlingRetriesWholeIdempotentWrite();
  await testPartialVideoUploadRollsBackExactChunkKeys();
  console.log('OK: reintentos BatchWrite por lote, throttling transitorio y rollback de chunks parciales');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
