/* Regresión: publicar una versión nueva debe invalidar la PWA instalada.
 * Ejecutar con: node tests/test-pwa-update-version.js
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.join(__dirname, '..');
var index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
var page404 = fs.readFileSync(path.join(root, '404.html'), 'utf8');
var sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
var version = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
var buildMatch = index.match(/window\.DREX_BUILD\s*=\s*['"]([^'"]+)['"]/);

assert(buildMatch, 'index.html debe incluir window.DREX_BUILD');
var build = buildMatch[1];

assert.strictEqual(index, page404, '404.html debe estar sincronizado con index.html');
assert.strictEqual(version.build, build, 'version.json.build debe coincidir con DREX_BUILD');
assert.strictEqual(version.minBuild, build, 'minBuild debe forzar a los clientes antiguos a actualizar');
assert.notStrictEqual(build, '2026-12-06T19:38:39Z', 'el sello del cliente no debe seguir en el build antiguo');
assert(version.version && version.version !== '1.5.7', 'la versión visible debe haberse incrementado');

var cacheVersion = sw.match(/const\s+DREX_SW_VERSION\s*=\s*['"]drex-v(\d+)['"]/);
assert(cacheVersion, 'sw.js debe declarar DREX_SW_VERSION');
assert(Number(cacheVersion[1]) >= 214, 'el caché instalado debe invalidarse desde drex-v214');
assert(sw.includes('self.skipWaiting()'), 'el service worker nuevo debe activarse sin esperar');
assert(sw.includes('self.clients.claim()'), 'el service worker nuevo debe tomar control del cliente');
assert(sw.includes("endsWith('/version.json')") && sw.includes('event.respondWith(fetch(req))'),
  'version.json debe servirse directamente de la red');

assert(index.includes('window.DrexForceUpdate'), 'el actualizador debe forzar la recarga del cliente viejo');
assert(index.includes('minBuild'), 'el actualizador debe reconocer el build mínimo requerido');
assert(index.includes('searchParams.set("drexv"'), 'la recarga debe evitar reutilizar la URL en caché');

console.log('OK: build, versión, service worker y HTML sincronizados para actualizar la PWA.');
