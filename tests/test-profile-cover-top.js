'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),fallback=fs.readFileSync(path.join(__dirname,'../404.html'),'utf8');
assert.equal(fallback,html,'404 must be an exact copy of index');
// Portada hasta arriba + iconos en circulos (estilo TikTok), mi perfil y ajeno
assert(html.includes('id="drex-profile-cover-top-css"'));
assert(html.includes('.xp-self-mobile .xp-cover,#author-profile-modal .xp-cover{height:calc(clamp(164px,45vw,205px) + var(--xp-topbar));margin-top:calc(var(--xp-topbar) * -1)}'),'cover reaches the top edge behind the icon bar');
assert(html.includes('linear-gradient(to bottom,rgba(0,0,0,0) 52%,var(--theme-surface) 100%)'),'cover fades into the app background');
assert(html.includes('background:rgba(10,14,28,.55)'),'top icons are dark translucent circles');
// Barra solida al bajar, en ambos perfiles
assert(html.includes('#profile-view.xp-top-scrolled .xp-self-bar,#author-profile-modal.xp-top-scrolled .xp-bar'));
const js=html.match(/<script id="drex-profile-cover-top-js">([\s\S]*?)<\/script>/)[1];
const listeners={};
const els={'profile-view':{scrollTop:0,classList:{toggle:(c,on)=>{els['profile-view'].scrolled=on}},addEventListener:(ev,fn)=>{listeners['profile-view']=fn}},
'author-profile-modal':{scrollTop:200,classList:{toggle:(c,on)=>{els['author-profile-modal'].scrolled=on}},addEventListener:(ev,fn)=>{listeners['author-profile-modal']=fn}}};
vm.runInNewContext(js,{document:{getElementById:id=>els[id]||null}});
assert.equal(els['profile-view'].scrolled,false,'top: transparent bar over cover');
assert.equal(els['author-profile-modal'].scrolled,true,'scrolled: solid bar');
els['profile-view'].scrollTop=300;listeners['profile-view']();
assert.equal(els['profile-view'].scrolled,true);
// Perfil ajeno: compartir directo en el grupo derecho, reusa xpShareAuthor
const authorBar=html.slice(html.indexOf('id="author-profile-modal"'),html.indexOf('id="author-profile-content"'));
assert(authorBar.includes('onclick="xpShareAuthor()" class="xp-icbtn" aria-label="Compartir perfil"'));
assert(authorBar.indexOf('xpShareAuthor()')<authorBar.indexOf('id="xp-more-btn"'),'share sits left of the ... menu');
assert(html.includes('window.xpShareAuthor=function'),'share handler still exists');
// Los controles de siempre siguen en su sitio
for(const marker of ['onclick="openHome()"','onclick="openAccountSwitcher()"','id="profile-visitors-entry-mount"','onclick="openProfileSettings()"','onclick="closeAuthorProfile()"','id="xp-menu"','onclick="openUpdateCoverView()"'])assert(html.includes(marker),marker);
console.log('Portada hasta arriba con difuminado e iconos en circulos (mi perfil y ajeno); barra solida al bajar. 404 identico: OK');
