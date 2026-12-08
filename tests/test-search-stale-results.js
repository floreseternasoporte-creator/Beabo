'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8'), html=read('index.html');
assert.equal(html,read('404.html'));
function cut(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i);return html.slice(i,j)}
const nodes=new Map(),pending=[],renders=[],history=[],timers=new Map();let timer=0;
const node=id=>{if(!nodes.has(id)){const cs=new Set();nodes.set(id,{classList:{contains:k=>cs.has(k),add:k=>cs.add(k),remove:k=>cs.delete(k),toggle(k,on){on?cs.add(k):cs.delete(k)}},style:{},value:'',focus(){},addEventListener(k,fn){this[k]=fn}})}return nodes.get(id)};
const api={document:{getElementById:node,querySelectorAll:()=>[],querySelector:()=>null},window:{},mainApp:node('main'),drexAppChromeAllowed:()=>true,
  drexPostSearchTerms:()=>[],drexPostSearchScore:()=>1,drexSearchPeopleQuery:s=>s,_getSearchPostsRaw:()=>new Promise((res,rej)=>pending.push({res,rej})),
  searchUserDirectoryByPrefix:async()=>Array.from({length:5},(_,i)=>({uid:'p'+i})),musicSearchTracks:async()=>[],
  isAccountBlockedForCurrentUser:()=>false,drexIsDeactivatedAccount:async()=>false,isAccountPrivate:async()=>false,
  DrexCloud:{auth:()=>({currentUser:{uid:'me'}})},
  renderPostsList:rows=>renders.push(rows.map(x=>x.id).join(',')),renderPhotosList(){},renderVideosList(){},renderAccountsList(){},renderMusicSearchList(){},
  setTimeout(fn,ms){timers.set(++timer,{fn,ms});return timer},clearTimeout(id){timers.delete(id)},appT:s=>s,saveRecentSearch:s=>history.push(s)};
const ctx=vm.createContext(api);vm.runInContext(cut('let searchRequestNonce=0;','let isPullRefreshing=')+cut('function searchByType(','const DREX_RECENT_SEARCHES_KEY=')+cut('function performRealTimeSearch(','function drexSearchPostMedia'),ctx);
const settle=()=>new Promise(r=>setImmediate(r));
const input=node('search-input'),loading=node('search-query-loading'),results=node('search-results-container'),view=node('search-view');
const query=q=>{input.value=q;ctx.performRealTimeSearch()};
const resolve=(req,id,postType='text')=>req.res([{id,postType,content:id}]);
(async()=>{
  query('primera');const old=pending.shift();
  ctx.clearSearchInput();resolve(old,'antiguo');await settle();
  assert.equal(renders.length,0);assert(results.classList.contains('hidden'));
  query('segunda');const whileTyping=pending.shift();
  input.value='tercera';input.input();resolve(whileTyping,'vieja');await settle();
  assert.equal(renders.length,0);
  const debounce=[...timers.entries()].find(([,x])=>x.ms===350);timers.delete(debounce[0]);debounce[1].fn();
  const typed=pending.shift();resolve(typed,'reciente');await settle();assert.deepEqual(renders,['reciente']);
  assert(!loading.classList.contains('active'));
  ctx.searchByType('photo','Fotos');const cat=pending.shift();query('cuarta');const latest=pending.shift();
  resolve(cat,'categoria-obsoleta','photo');await settle();assert(!loading.classList.contains('hidden'));
  resolve(latest,'cuarta');await settle();assert.deepEqual(renders,['reciente','cuarta']);
  const save=[...timers.values()].find(x=>x.ms===1500);assert(save);ctx.closeSearch();save.fn();assert.deepEqual(history,[]);
  view.classList.remove('hidden');query('quinta');const closing=pending.shift();ctx.closeSearch();resolve(closing,'cerrado');await settle();
  assert.deepEqual(renders,['reciente','cuarta']);
  console.log('OK: limpiar, escribir, cambiar categoría y cerrar no repintan resultados anteriores.');
})().catch(e=>{console.error(e);process.exitCode=1});
