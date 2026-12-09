"use strict";
const assert = require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const {normalize, money}=require('../drex-monetization.js');
const {join}=require('node:path');
for(const file of ['index.html','404.html']){
 const rendered=fs.readFileSync(join(__dirname,"..",file),"utf8");
 assert.doesNotMatch(rendered, /id="drex-monetization-settings" hidden/);
 assert.match(rendered, /id="drex-monetization-settings"/);
 assert.match(rendered, /Monetización/);
 assert.match(rendered, /<script defer src="\.\/drex-monetization\.js"><\/script>/);
}

const base={uid:'test',sandbox:true,state:'active'};
assert.throws(()=>normalize({...base,sandbox:false},'test'));
assert.throws(()=>normalize(base,'other'));
assert.equal(money(1,'coins'),'1 moneda');
assert.equal(money(7,'USD'),'—');
assert.equal(money(-1,'coins'),'—');
assert.equal(normalize({...base,earnings:{currency:'coins',estimatedMinor:12,pendingMinor:9,payableMinor:5}},'test').payable,'—');
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.own='';}
 append(...parts){this.children.push(...parts)}
 replaceChildren(...parts){this.children=[...parts]}
 setAttribute(){}
 addEventListener(event,cb){this.handlers[event]=cb}
 set textContent(v){this.own=v;this.children=[]}
 get textContent(){return this.own+this.children.map(c=>c.textContent).join(' ')}
 querySelectorAll(q){const all=this.children.flatMap(c=>[c,...c.querySelectorAll(q)]);return all.filter(x=>q==='button'?x.tag==='button':String(x.className||'').split(/\s+/).includes(q.slice(1)))}
 querySelector(q){return this.querySelectorAll(q)[0]}
 showModal(){this.open=true}
 close(){this.open=false;this.handlers.close?.()}
 focus(){this.focused=true}
}
const document={body:new Element('body'),createElement:tag=>new Element(tag),currentScript:{src:'https://example.test/Beabo/drex-monetization.js'}};
let authorizeCalls=0, reads=0, uid="test", watcher;
const auth={get currentUser(){return {uid}},onAuthStateChanged(cb){watcher=cb;return()=>{watcher=null}}};
const window={document,location:{origin:'https://example.test'}};
const context={window,DrexCloud:{auth:()=>auth},AbortController,Intl,Date,URL};
vm.runInNewContext(fs.readFileSync('drex-monetization.js','utf8'),context);
const click=(d,label)=>{const b=d.querySelectorAll('button').find(x=>x.textContent===label);assert(b,label);return b.handlers.click()};
const tick=()=>new Promise(r=>setTimeout(r,0));
(async()=>{
 const trigger=new Element('button');
 window.DrexMonetizationAdapter={
  getAccount:async()=>{reads++;return {...base,state:'eligible',uid}},
  activate:async()=>{authorizeCalls++;return {...base,uid,earnings:{currency:'coins',estimatedMinor:70,pendingMinor:70,payableMinor:0}}}
 };
 window.openDrexMonetization(trigger);
 const dia=document.body.children[0];
 assert.match(dia.textContent,/Abrir demostración/);
 assert.match(dia.textContent,/Todavía no puedes recibir pagos/);
 assert.equal(dia.querySelector('.dmon-preview-link').href,'https://example.test/Beabo/tools/drex-post-gifts-preview.html');
 assert.equal(authorizeCalls,0);
 assert.equal(reads,0);
 dia.close();
 window.DREX_POST_GIFTS_SANDBOX=true;
 window.openDrexMonetization(trigger);await tick();
 assert.match(dia.textContent,/Tu cuenta es elegible/);
 click(dia,'Activar monetización');
 assert.equal(authorizeCalls,0);
 click(dia,'Cancelar');
 click(dia,'Activar monetización');
 await click(dia,'Confirmar activación');
 assert.equal(authorizeCalls,1);
 assert.match(dia.textContent,/70 monedas/);
 assert.match(dia.textContent,/0 monedas/);
 assert.match(dia.textContent,/sin dinero real/);
 uid='second';watcher();await tick();
 assert.doesNotMatch(dia.textContent,/70 monedas/);
 dia.close();assert(trigger.focused);assert.equal(watcher,null);
 console.log('Monetización: ruta desde Ajustes, bloqueo sin bandera, confirmación, Monedas de prueba y aislamiento por cuenta verificados.');
})().catch(e=>{console.error(e);process.exitCode=1});
