'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = read('index.html');
assert.equal(html, read('404.html'));
assert.match(html, /<script src="drex-profile-tabs\.js" defer><\/script>/);
for (const id of ['my-profile-tablist', 'author-profile-tablist']) {
  assert.match(html, new RegExp('id="' + id + '" class="xp-tablist" role="tablist"'));
  assert.match(html, new RegExp('class="xp-tab-more"[^>]*aria-controls="' + id + '" hidden'));
}

const mobile = {matches: true};
let selected = 0;
let focus = -1;
const listeners = {};
let sync;
const tabs = Array.from({length: 5}, (_, index) => ({
  hidden: index === 4,
  getAttribute: () => String(selected === index),
  getBoundingClientRect: () => ({left: index * 100 - list.scrollLeft, right: (index + 1) * 100 - list.scrollLeft}),
  focus: () => { focus = index; },
  click: () => { selected = index; sync(); },
}));
const list = {
  scrollWidth: 400,
  scrollLeft: 0,
  get clientWidth() { return bar.clientWidth - (more.hidden ? 0 : 44); },
  querySelectorAll: () => tabs,
  addEventListener: (name, callback) => { listeners[name] = callback; },
  getBoundingClientRect() { return {left: 0, right: this.clientWidth}; },
  scrollTo({left, behavior}) {
    assert.equal(behavior, 'auto');
    this.scrollLeft = Math.max(0, Math.min(left, this.scrollWidth - this.clientWidth));
    listeners.scroll();
  },
  scrollBy({left, behavior}) { this.scrollTo({left: this.scrollLeft + left, behavior}); },
};
const more = {
  hidden: true,
  classList: {toggle() {}},
  setAttribute(name, value) { this[name] = value; },
  addEventListener(name, callback) { listeners[name] = callback; },
};
const bar = {clientWidth: 390, querySelector: selector => selector === '.xp-tablist' ? list : more};
vm.runInNewContext(read('drex-profile-tabs.js'), {
  getComputedStyle: tab => ({display: tab.hidden ? 'none' : 'block'}),
  matchMedia: query => query.includes('max-width') ? mobile : {matches: true},
  document: {querySelectorAll: () => [bar]},
  window: {addEventListener: (name, callback) => { listeners[name] = callback; }},
  MutationObserver: class { constructor(callback) { sync = callback; } observe() {} },
});

assert.equal(more.hidden, false);
assert.equal(more['aria-label'], 'Siguiente');
listeners.click();
assert.equal(more['aria-label'], 'Anterior');
assert.equal(selected, 0, 'desplazar no debe activar otra sección');
listeners.click();
assert.equal(list.scrollLeft, 0);

let prevented = false;
listeners.keydown({target: tabs[0], key: 'End', preventDefault() { prevented = true; }});
assert.equal(prevented, true);
assert.equal(focus, 3);
assert.equal(selected, 3);
assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, -1, -1, 0, -1]);
assert.equal(more['aria-label'], 'Anterior');

bar.clientWidth = 600;
listeners.resize();
assert.equal(more.hidden, true);
bar.clientWidth = 320;
mobile.matches = false;
listeners.resize();
assert.equal(more.hidden, true);
console.log('OK: control de pestañas proporcional, navegación con teclado y sin cambiar de sección al desplazar.');
