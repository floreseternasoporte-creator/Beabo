'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
assert.match(html,/#chat-room-view #chat-room-messages \{[^}]*padding-inline: var\(--drex-chat-pad-start\) var\(--drex-chat-pad-end\)/);
assert.match(html,/#chat-room-view #chat-main-toolbar \{[^}]*padding-inline: var\(--drex-chat-pad-start\) var\(--drex-chat-pad-end\)/);
assert.match(html,/id="chat-main-toolbar"[^>]+safe-area-inset-bottom/);
let c;
const mk=(id='',ts)=>({id,dataset:ts==null?{}:{chatTimelineTs:String(+ts)},children:[],parent:null,
  get nextSibling(){return this.parent?.children[this.parent.children.indexOf(this)+1]||null},
  appendChild(n){this.insertBefore(n,null)},
  insertBefore(n,b){if(n===b)return;n.remove();const i=b?this.children.indexOf(b):this.children.length;assert(i>=0);this.children.splice(i,0,n);n.parent=this},
  remove(){if(this.parent){const a=this.parent.children;a.splice(a.indexOf(this),1);this.parent=null}},
  classList:{contains:()=>false},querySelector:()=>null,querySelectorAll(q){return this.children.filter(n=>n.className?.split(' ').includes(q.slice(1)))},
  getBoundingClientRect(){const i=this.parent?this.parent.children.indexOf(this):0;return {top:i*40,bottom:i*40+40}},
  scrollTop:23,scrollHeight:900});
const ctx=vm.createContext({document:{createElement:()=>mk()},drexChatLocale:()=> 'es',getAppLanguage:()=> 'es',appT:s=>s,chatAtLatestMessage:()=>false});
const start=html.indexOf('function drexChatTimestamp'),end=html.indexOf('function formatRelativeTime',start);assert(start>=0&&end>start);
vm.runInContext(html.slice(start,end),ctx);
const now=new Date();now.setHours(12,0,0,0);const old=new Date(now);old.setDate(old.getDate()-4);
c=mk();
const more=mk('more'), today=mk('new',now), older=mk('old-call',old), pending=mk('pending'), same=mk('old-note',new Date(+old+30000));
for(const n of [more,today,older,same,pending])c.appendChild(n);
ctx.drexChatRepairTimeline(c);
assert.deepEqual(c.children.filter(n=>n.id).map(n=>n.id),['more','old-call','old-note','new','pending']);
assert.equal(c.querySelectorAll('.chat-date-separator').length,2);
assert.equal(c.querySelectorAll('.chat-date-separator').at(-1).children[0].textContent,'Hoy');
assert.equal(ctx.drexChatRepairTimeline(c),false);
assert.deepEqual(Array.from(ctx.drexChatTimelineSorted([{id:'new',timestamp:+now},{id:'old',createdAt:old.toISOString()}]),m=>m.id),['old','new']);
console.log('OK: márgenes seguros, llamada atrasada antes de Hoy y reintento conservado.');
