'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const html=read('index.html'),sw=read('sw.js');
assert.equal(html,read('404.html'));
assert.match(html,/digits\.className="drex-2026-crystal-text";digits\.textContent="2026";chip\.appendChild\(digits\)/);
assert.doesNotMatch(html,/chip\.textContent="Wrapped"|--drex-2026-glass/);
assert.match(html,/\.dw-chip:before\{[^}]*conic-gradient\(/);
assert.match(html,/\.dw-chip:after\{[^}]*background:#0b0b12/);
assert.match(html,/\.dw-chip \.drex-2026-crystal-text \{[^}]*background-clip: text/);
assert.match(html,/@media \(forced-colors:active\) \{[^}]*color: ButtonText/);
const home=html.slice(html.indexOf('id="help-home"'),html.indexOf('id="help-center"'));
assert.equal((home.match(/<section class="drex-support-home-group"/g)||[]).length,2);
for(const f of ['openHelpCenter','openSupportCases','openReportProblem'])assert(home.includes('onclick="'+f+'()"'));
const events={};const fresh={ok:true,clone(){return this}},cached={ok:true};let offline=false;
vm.runInNewContext(sw,{self:{addEventListener:(ev,fn)=>{events[ev]=fn}},caches:{match:async()=>cached,open:async()=>({put:async()=>{}})},fetch:async()=>{if(offline)throw Error('offline');return fresh},URL,AbortController,setTimeout:()=>0});
function nav(query){
 let p;events.fetch({request:{url:'https://drex.example/'+query,method:'GET',mode:'navigate',headers:{get(){return null}}},respondWith:r=>{p=r;}});
 return p;
}
(async()=>{
 assert.equal(await nav(''),cached,'normal navigation retains fast cached behavior');
 assert.equal(await nav('?drexv=1'),fresh,'manual/forced update must wait for new HTML');
 offline=true;assert.equal(await nav('?drexv=1'),cached,'offline update can still open the app');
 console.log('OK: botón 2026, accesos de Soporte y actualización de la PWA sin perder respaldo offline.');
})().catch(e=>{console.error(e);process.exitCode=1});
