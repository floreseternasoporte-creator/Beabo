'use strict';
/* El documento completo communityNotes/<id>/video/dubbing prevalece sobre
 * hojas legacy descendientes durante cualquier reconstrucción del subárbol. */
const path = require('path');
const { __internals: I } = require(path.join(__dirname, '..', 'drex-cloud.js'));
const { __internals: I3 } = require(path.join(__dirname, '..', 'drex-cloud.v3.js'));
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  OK  ' + name);
  else { failures++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
function leaf(segs, value) { return { segs: segs.slice(), value }; }
function startsWith(pathValue, prefix) {
  return pathValue.length >= prefix.length && prefix.every((part, i) => pathValue[i] === part);
}

const postId = 'P890FTzHDVroxVhxS2j';
const docPath = ['communityNotes', postId, 'video', 'dubbing'];
const fullDubbing = { status: 'failed', languages: ['en', 'pt'], requestId: 'request-1' };
const originalJson = JSON.stringify(fullDubbing);
// Simula las filas ordenadas por sort key: el documento exacto va antes que sus
// antiguas hojas status/languages, que no deben revivir un estado queued.
const leaves = [
  leaf(docPath, fullDubbing),
  leaf(docPath.concat('status'), 'queued'),
  leaf(docPath.concat('languages'), ['es']),
  leaf(['communityNotes', postId, 'text'], 'post body')
];

const post = I.unflatten(leaves, ['communityNotes', postId]);
check('lectura del post respeta status failed', post.video.dubbing.status === 'failed');
check('lectura del post conserva los datos completos del documento',
  JSON.stringify(post.video.dubbing) === originalJson, JSON.stringify(post.video.dubbing));
const postV3 = I3.unflatten(leaves, ['communityNotes', postId]);
check('SDK v3 también respeta el status authoritative',
  postV3.video.dubbing.status === 'failed' && JSON.stringify(postV3.video.dubbing) === originalJson);
const routeLeaves = leaves.filter(item => startsWith(item.segs, docPath));
check('la ruta exacta de dubbing devuelve el documento autoritativo',
  JSON.stringify(I.unflatten(routeLeaves, docPath)) === originalJson);
const list = I.unflatten(leaves, ['communityNotes']);
check('lista de posts conserva el status y el documento del post',
  list[postId].video.dubbing.status === 'failed' && JSON.stringify(list[postId].video.dubbing) === originalJson);
const reversedPost = I.unflatten(leaves.slice().reverse(), ['communityNotes', postId]);
check('el documento sigue siendo autoritativo con otro orden de filas',
  JSON.stringify(reversedPost.video.dubbing) === originalJson);
check('reconstruir no muta el documento fuente', JSON.stringify(fullDubbing) === originalJson);

const legacyOnly = [
  leaf(docPath.concat('status'), 'queued'),
  leaf(docPath.concat('languages'), ['es'])
];
const legacy = I.unflatten(legacyOnly, docPath);
check('sin documento padre conserva la semántica legacy',
  legacy.status === 'queued' && JSON.stringify(legacy.languages) === '["es"]');

const unrelated = [
  leaf(['communityNotes', 'otherPost', 'video', 'metadata'], { status: 'old' }),
  leaf(['communityNotes', 'otherPost', 'video', 'metadata', 'status'], 'new')
];
const unrelatedValue = I.unflatten(unrelated, ['communityNotes', 'otherPost']);
check('no altera la semántica de documentos ajenos a dubbing',
  unrelatedValue.video.metadata.status === 'new');

console.log(failures === 0 ? '\nTODOS LOS TESTS OK' : '\n' + failures + ' FALLOS');
process.exit(failures === 0 ? 0 : 1);
