'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),fallback=fs.readFileSync(path.join(__dirname,'../404.html'),'utf8');
assert.equal(fallback,html,'404 must be an exact copy of index');
// Cajita de regalo: fuera de Inicio, dentro de mi perfil
assert(!html.includes('id="drex-header-gift"'),'gift box left the home header');
assert(html.includes('id="drex-profile-gift" onclick="drexOpenChristmasGift()"'),'gift box lives in my profile');
assert(html.includes('if(logo)logo.style.left="50%"'),'home logo stays centered');
// Icono buscar personas arriba en mi perfil
assert(html.includes('id="drex-profile-find" onclick="drexOpenFindPeople()"'));
// Seccion Encontrar personas con funciones reales
for(const marker of ['id="drex-find-people-css"','window.drexOpenFindPeople','window.drexCloseFindPeople',
  'searchUserDirectoryByPrefix','requestOrFollowUser','shareMyProfile','facebook.com/sharer/sharer.php',
  'navigator.contacts','BarcodeDetector','new QRCode(box','openAuthorProfile(pid)','openAuthorProfileByUsername(handle)'])
  assert(html.includes(marker),marker);
for(const row of ['discover','followback','qr','invite','contacts','facebook'])
  assert(html.includes('"'+row+'"'),'row '+row);
// La logica de sugeridas excluye a quien ya sigo y prioriza seguir de vuelta
const js=html.match(/<script id="drex-find-people-js">([\s\S]*?)<\/script>/)[1];
new vm.Script(js); // sintaxis valida
assert(js.includes('state.following.has(uid)||state.dismissed.has(uid)'));
assert(js.includes('state.followers.has(b.uid)?1:0'));
// Textos EN de la seccion
const en=fs.readFileSync(path.join(__dirname,'../drex-i18n-en.js'),'utf8');
assert(en.includes('"Encontrar personas": "Find people"'));
assert(en.includes('"Seguir de vuelta": "Follow back"'));
new vm.Script(en);
console.log('Encontrar personas en mi perfil + cajita de regalo mudada de Inicio. 404 identico: OK');
