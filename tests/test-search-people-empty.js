'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.equal(html, fs.readFileSync(path.join(root, '404.html'), 'utf8'));
assert.match(html, /id="search-tab-posts"[^>]*>Publicaciones<\/button>/);
assert.match(html, /id="search-tab-accounts"[^>]*>Personas<\/button>/);
assert.match(html, /peopleQuery=drexSearchPeopleQuery\(query\);const usersPromise=searchUserDirectoryByPrefix\(peopleQuery,30\)/);

const st = html.indexOf('function drexSearchPeopleQuery(');
const en = html.indexOf('function removeRecentSearch(', st);
assert.ok(st >= 0 && en > st);
let language = 'es', tabClicks = 0, tabFocus = 0;
const input = { value: '@Luci' };
const posts = { click() {tabClicks++;}, focus() {tabFocus++;} };
const peopleTitle = {};
const nodes = {'search-input':input,'search-tab-posts':posts,'search-accounts-title':peopleTitle};
const ctx = vm.createContext({
  document:{getElementById:id=>nodes[id]??null},
  appT: str => str,
  getAppLanguage: () => language,
  escapeHTML: s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]),
});
vm.runInContext(html.slice(st, en), ctx);
assert.equal(ctx.drexSearchPeopleQuery(' @Luci  '), 'Luci');
assert.equal(ctx.drexSearchPeopleQuery('Luci'), 'Luci');
assert.equal(ctx.drexSearchPeopleQuery('Luci Vega'), 'Luci Vega');
assert.equal(ctx.drexSearchPeopleQuery('nick@site.example'), 'nick@site.example');
assert.match(ctx.drexSearchPeopleEmptyHTML(), /No encontramos a nadie/);
assert.match(ctx.drexSearchPeopleEmptyHTML(), /@Luci/);
assert.match(ctx.drexSearchPeopleEmptyHTML(), /onclick="drexSearchShowPosts\(\)"/);
ctx.drexSearchShowPosts();
assert.equal(input.value, '@Luci');
assert.equal(tabClicks, 1);
assert.equal(tabFocus, 1);
ctx.drexSyncSearchLabels('es');
assert.equal(peopleTitle.textContent, 'Personas');
language = 'en';
assert.match(ctx.drexSearchPeopleEmptyHTML(), /View posts/);
ctx.drexSyncSearchLabels('en');
assert.equal(peopleTitle.textContent, 'People');
input.value = 'Lucía <3';
assert.match(ctx.drexSearchPeopleEmptyHTML(), /Lucía &lt;3/);
input.value = '';
assert.doesNotMatch(ctx.drexSearchPeopleEmptyHTML(), /drexSearchShowPosts/);
console.log('OK: «Personas», búsqueda con @, ayuda localizada y salto a publicaciones sin perder la consulta.');
