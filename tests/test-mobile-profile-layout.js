'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
assert.equal(html, fs.readFileSync(path.join(__dirname, '../404.html'), 'utf8'));
const mobileStart = html.indexOf('class="block lg:hidden pb-24 xp-self-mobile"');
const mobile = html.slice(mobileStart, html.indexOf('id="myptab-posts"', mobileStart));
const visitorStart = html.indexOf('id="author-profile-content"');
const visitor = html.slice(visitorStart, html.indexOf('id="aptab-posts"', visitorStart));
assert.ok(mobile.length && visitor.length);
assert.equal([...mobile.matchAll(/onclick="openEditProfile\(\)"/g)].length, 1);
assert.match(mobile, /data-drex-i18n="Editar perfil">Editar perfil</);
for (const handler of ['shareMyProfile', 'openPulsoView', 'openUpdateCoverView', 'openMyFollowersModal', 'openMyFollowingModal']) {
  assert.ok(mobile.includes(handler + '('), handler);
}
for (const handler of ['followAuthor', 'openChatFromUserSelection', 'openFollowersModal', 'openFollowingModal']) {
  assert.ok(visitor.includes(handler + '('), handler);
}
assert.match(visitor, /id="follow-button-text">Seguir</);
assert.equal([...html.matchAll(/class="xp-empty"><p>\$\{escapeHtml\(appT\("Sin publicaciones todavía"\)\)\}/g)].length, 2);
assert.match(html, /--xp-default-cover:var\(--theme-surface-muted\)/);
assert.match(html, /th\.id==="default"\?"var\(--xp-default-cover, "\+th\.css\+"\)":th\.css/);
console.log('OK: perfiles móviles, acciones conservadas, traducciones y portada personalizable.');
