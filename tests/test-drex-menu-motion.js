const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
for (const name of ['index.html','404.html']) {
  const page=readFileSync(path.join(__dirname,'..',name),'utf8');
  assert.match(page, /@media \(prefers-reduced-motion:reduce\)\s*\{\s*#side-panel-overlay[^}]+transition:none/);
  assert.match(page, /id="side-panel-drawer"[^>]+inert aria-hidden="true"/);
  assert.match(page, /id="drex-menu-dismiss"[^>]+Cerrar menú[^>]+data-autofocus/);
  assert.equal([...page.matchAll(/id="drex-menu-toggle"/g)].length, 1);
  const open = page.slice(page.indexOf('function openSidePanel()'), page.indexOf('(function setupAvatarLongPress()'));
  const close = page.slice(page.indexOf('function closeSidePanel()'), page.indexOf('function initSidePanelGesture()'));
  const inert = new Map([['inert',''], ['aria-hidden','true']]);
  const panelClasses = new Set();
  const overlayClasses = new Set(['hidden']);
  const classes = set => ({add:x => set.add(x), remove:x => set.delete(x)});
  const expanded = new Map();
  const trigger = {setAttribute:(k,v) => expanded.set(k,v), getClientRects:() => [1], focus() { document.activeElement = this; }};
  const overlay = {classList:classes(overlayClasses)};
  const drawer = {classList:classes(panelClasses), setAttribute:(k,v) => inert.set(k,v),
    removeAttribute:k => inert.delete(k), contains:el => el === drawer};
  const document = {activeElement:trigger, getElementById:id => ({
    'drex-menu-toggle':trigger, 'side-panel-overlay':overlay, 'side-panel-drawer':drawer,
  }[id])};
  let locks = 0, hydrations = 0;
  const context = vm.createContext({document, sidePanelOpen:false,
    lockBodyScroll:() => locks++, unlockBodyScroll:() => locks--, hydrateSidePanelProfile:() => hydrations++});
  vm.runInContext(open + close, context);
  context.closeSidePanel();
  assert.equal(locks, 0);
  context.openSidePanel();
  context.openSidePanel();
  assert.equal(hydrations, 1);
  assert.equal(locks, 1);
  assert.equal(expanded.get('aria-expanded'), 'true');
  assert.equal(inert.has('inert'), false);
  assert.equal(panelClasses.has('is-open'), true);
  assert.equal(overlayClasses.has('hidden'), false);
  document.activeElement = drawer;
  context.closeSidePanel();
  assert.equal(document.activeElement, trigger);
  assert.equal(locks, 0);
  assert.equal(inert.has('inert'), true);
  assert.equal(panelClasses.has('is-open'), false);
  assert.equal(overlayClasses.has('hidden'), true);
  assert.equal(expanded.get('aria-expanded'), 'false');
  context.openSidePanel();
  assert.equal(overlayClasses.has('hidden'), false, 'Rapid reopen keeps backdrop visible');
  context.closeSidePanel();
  context.closeSidePanel();
  assert.equal(locks, 0);
  console.log(name + ': menu state, focus, rapid toggle and reduced motion passed');
}
