const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const home = html.slice(html.indexOf('<section id="home-community-feed"'), html.indexOf('</section>', html.indexOf('<section id="home-community-feed"')));
assert.deepEqual([...home.matchAll(/data-tab="([^"]+)"/g)].map(match => match[1]), ['foryou', 'following', 'popular']);
assert.match(home, /data-tab="foryou"[^>]+aria-selected="true"/);
assert.doesNotMatch(home, /drex-home-compose|Nueva publicación/);
const top = html.slice(html.indexOf('<div id="top-nav"'), html.indexOf('<div id="side-panel-overlay"'));
const createClick = top.match(/id="drex-header-create" onclick="([^"]+)" aria-label="Crear" aria-controls="creator-hub-view"/);
assert.ok(createClick && createClick.index < top.indexOf('onclick="openNotifications()"'));
const nav = html.slice(html.indexOf('<div id="bottom-nav"'), html.indexOf('<nav id="desktop-sidebar"'));
const tabs = [...nav.matchAll(/id="([^"]+)" data-nav-index="(\d+)"/g)].map(([,id,n]) => [id,Number(n)]);
assert.deepEqual(tabs, [['nav-btn-0',0], ['nav-btn-buscar',1], ['nav-btn-2',2], ['nav-btn-perfil',3]]);
assert.doesNotMatch(nav, /openCreatorHub|nav-create/);
assert.match(html, /setActiveNavTab\(2\);loadChatInboxHeader\(\)/);
let launches = 0;
vm.runInNewContext(createClick[1], {openCreatorHub: () => launches++});
assert.equal(launches,1, 'El botón superior abre el menú de creación existente.');
const createCss = html.match(/#drex-header-create\{([^}]*)}/)[1];
assert.match(createCss, /width:44px;height:44px/);
assert.match(createCss, /color:#1c2b4a;background:transparent/);
assert.match(html, /body\.theme-dark #drex-header-create\{color:var\(--theme-text\)\}/);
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
  assert.doesNotMatch(render(mode), /openNoteCreation|Crear publicación/);
  assert.doesNotMatch(render(mode), /openSearchView/);
}
assert.equal(fs.readFileSync(path.join(root, '404.html'), 'utf8'), html);
console.log('OK: Crear está junto a Notificaciones, la navegación tiene cuatro pestañas y el feed no duplica Crear.');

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
