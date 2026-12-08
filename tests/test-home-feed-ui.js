const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const home = html.slice(html.indexOf('<section id="home-community-feed"'), html.indexOf('</section>', html.indexOf('<section id="home-community-feed"')));
assert.deepEqual([...home.matchAll(/data-tab="([^"]+)"/g)].map(match => match[1]), ['foryou', 'following', 'popular']);
assert.match(home, /data-tab="foryou"[^>]+aria-selected="true"/);
assert.match(home, /class="drex-home-compose" onclick="openNoteCreation\(\)"/);
assert.match(home, /id="drex-snap-tray"/);
assert.match(home, /id="feed-new-posts-pill"/);
const empty = html.slice(html.indexOf('function snfFeedEmptyHTML('), html.indexOf('function snfFeedSkeletonHTML('));
const render = vm.runInNewContext(empty + '\nsnfFeedEmptyHTML', {
  appT: value => value,
  escapeHtml: value => value.replace(/[&<>]/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[ch]))
});
assert.match(render('following'), /onclick="openSearchView\(\)">Buscar personas<\/button>/);
assert.doesNotMatch(render('following'), /openNoteCreation/);
for (const mode of ['foryou', 'popular']) {
  assert.match(render(mode), /onclick="openNoteCreation\(\)">Crear publicación<\/button>/);
  assert.doesNotMatch(render(mode), /openSearchView/);
}
assert.equal(fs.readFileSync(path.join(root, '404.html'), 'utf8'), html);
console.log('OK: Inicio conserva sus pestañas y abre el editor o la búsqueda según el estado.');

const errorStart = html.indexOf('function snfFeedErrorHTML(');
const errorEnd = html.indexOf('function snfFeedEmptyHTML(', errorStart);
assert.ok(errorStart >= 0 && errorEnd > errorStart);
const calls = [];
const retryContext = vm.createContext({
  appT: value => value,
  escapeHtml: value => value,
  currentFeedTab: 'following',
  currentFeedFlairFilter: 'music',
  location: { reload: () => assert.fail('Intentar de nuevo no debe recargar la página') },
  loadNotes: (showLoader, mode) => {
    calls.push([showLoader, mode, retryContext.currentFeedFlairFilter]);
    return 'loading';
  },
});
vm.runInContext(html.slice(errorStart, errorEnd), retryContext);
const errorMarkup = vm.runInContext('snfFeedErrorHTML()', retryContext);
const retryClick = errorMarkup.match(/<button onclick="([^"]+)"/)[1];
assert.equal(vm.runInContext(retryClick, retryContext), 'loading');
retryContext.currentFeedTab = 'popular';
vm.runInContext(retryClick, retryContext);
retryContext.currentFeedTab = '';
vm.runInContext(retryClick, retryContext);
assert.deepEqual(calls, [
  [true, 'following', 'music'],
  [true, 'popular', 'music'],
  [true, 'foryou', 'music'],
]);
console.log('OK: Reintentar mantiene el filtro, recarga la pestaña activa y no refresca la página.');
