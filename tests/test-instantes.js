'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function block(a,b){const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i,a);return html.slice(i,j)}
const inbox=block('<div id="chat-inbox-view"','<dialog id="drex-instant-compose"');
assert.match(inbox,/id="drex-snap-tray"/);
assert.equal((html.match(/id="drex-snap-tray"/g)||[]).length,1);
assert(inbox.indexOf('id="drex-snap-tray"')<inbox.indexOf('id="chat-conversations-list"'));
assert(!html.includes('id="drex-snap-file"'));
assert.match(block('function openChatInboxView(){','async function _markAllChatsRead'),/drexSnapLoadTray\(\)/);
assert(!block('function drexSnapCanView(){','function drexSnapMe()').includes("DrexPlus"));
class El {
 constructor(){this.children=[];this.attrs={};this.listeners={};this.classList={add:()=>{},remove:()=>{},contains:()=>false};this.style={}}
 appendChild(n){this.children.push(n)} replaceChildren(){this.children=[]}
 setAttribute(k,v){this.attrs[k]=v} addEventListener(k,f){this.listeners[k]=f}
}
const elements={}, get=id=>elements[id]||=new El();
let uid='me',plus=true,next=0,reloads=0,reply=null,sheet=null;
const now=Date.now(), records={'snapshots/legacy':{a:'me',img:1,expiresAt:now+99999},'userSnapshots/me/legacy':{t:1},'snapshots/other':{a:'friend',type:'text',text:'Hola',expiresAt:now+99999}};const writes=[];
function val(p){if(Object.hasOwn(records,p))return records[p];let out={};for(const [k,v] of Object.entries(records))if(k.startsWith(p+'/')&&!k.slice(p.length+1).includes('/'))out[k.slice(p.length+1)]=v;return out}
function ref(p){return {key:p.split('/').pop(),set:async v=>{writes.push(p);records[p]=v},remove:async()=>{writes.push('delete:'+p);delete records[p]},once:async()=>({val:()=>val(p)}),push:()=>ref(p+'/n'+(++next))}}
const context={console,Date,Promise,Map,Set,Array,Object,JSON,Math,document:{getElementById:get,createElement:()=>new El()},drexSnapMe:()=>uid,DrexPlus:{effectivePlan:()=>plus?"monthly":null},drexSnapDb:()=>({ref}),DREX_SNAP_TTL_MS:5*3600*1000,_snapAuthorSnaps:{},_snapAuthorCache:{me:{name:'Yo',ava:''},friend:{name:'Amigo',ava:''}},_CHAT_DEFAULT_AVATAR:'default',getSafeMediaUrlRaw:()=>'',appT:x=>x,showMiniToast:()=>{},drexSnapLoadTray:()=>reloads++,drexSnapIsExpired:s=>s.expiresAt<Date.now(),drexConfirm:async()=>true,openChatRoomFromInbox:id=>reply=id,drexSnapToggleMute:()=>{}};
context.window=context;context.DrexSheet={show:v=>sheet=v};vm.createContext(context);
vm.runInContext(block('function drexSnapCanView(){','function drexSnapMe()')+block('function drexInstantNormalize','function drexSnapLoadImage')+block('function drexSnapRenderTray(','function drexSnapRenderSkeleton(')+block('function drexSnapOpenAuthor(','function drexSnapOpenViewer('),context);
(async()=>{
 assert.equal(context.drexInstantNormalize('  hola\nqué tal  '),'hola qué tal');
 assert.equal(Array.from(context.drexInstantNormalize('😀'.repeat(80))).length,60);
 assert.equal(await context.drexInstantPublish('   '),false);
 plus=false;uid=null;assert.equal(await context.drexInstantPublish('sin sesión'),false);assert.equal(writes.length,0);uid='me';assert.equal(context.drexSnapCanView(),true);
 assert.equal(await context.drexInstantPublish('Primer instante'),true);assert.equal(records['snapshots/n1'].text,'Primer instante');assert.equal(records['snapshots/n1'].type,'text');assert(!('img' in records['snapshots/n1']));assert.equal(records['snapshots/n1'].expiresAt-records['snapshots/n1'].createdAt,5*3600*1000);assert(records['snapshots/legacy']);
 assert.equal(await context.drexInstantPublish('Segundo instante'),true);assert(!records['snapshots/n1']);assert.equal(records['snapshots/n2'].text,'Segundo instante');assert(records['snapshots/legacy']);assert(records['snapshots/other']);
 const me={...records['snapshots/n2'],id:'n2'},friend={...records['snapshots/other'],id:'other'};
 context._snapAuthorSnaps={me:[me],friend:[friend]};context.drexSnapRenderTray([friend,me],{},now);
 const row=get('drex-snap-row');assert.equal(row.children.length,2);assert.match(row.children[0].className,/is-mine/);assert.equal(row.children[0].children[0].children[0].textContent,'Segundo instante');assert.equal(row.children[1].children[0].children[0].textContent,'Hola');
 row.children[1].listeners.click();assert.equal(sheet.title,'Amigo');assert.equal(sheet.body,'Hola');sheet.actions[0].onClick();assert.equal(reply,'friend');
 context.drexSnapOpenAuthor('me');assert.equal(sheet.title,'Tu instante');assert.equal(sheet.actions.length,2);
 await context.drexInstantDelete(me);assert(!records['snapshots/n2']);assert(records['snapshots/legacy']);assert(records['snapshots/other']);assert(reloads>=3);
 assert(!writes.some(w=>w.includes('snapImages')));
 console.log('Instantes: ubicación, 60 caracteres, acceso gratis con sesión, texto, expiración, sustitución, respuesta, eliminación e imágenes antiguas: OK');
})().catch(e=>{console.error(e);process.exitCode=1});
