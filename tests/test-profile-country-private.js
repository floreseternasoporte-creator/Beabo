'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8'), html=read('index.html');
assert.equal(html,read('404.html'));
assert.doesNotMatch(html,/renderAuthorLanguageBadges\(|renderProfileIdentityBadges\(|\/countryCode"\)\.once|flagcdn\.com\/w40|updates\.countryCode=_onbSelectedCountry|onb-country-error/);
assert.match(html,/authorLocationPill\.textContent="";authorLocationPill\.classList\.add\("hidden"\)/);
assert.match(html,/for\(const field of \["country","countryCode","authorCountryCode","location","city"\]\)delete updates\[field\]/);
const start=html.indexOf('function drexPrivateLocationKey'),end=html.indexOf('function normalizeCountryQuery',start);assert(start>0&&end>start);
let uid='owner',blocked=false,dbFail=false;const storage=new Map(),writes=[],preview={};
const ctx=vm.createContext({
  document:{getElementById:()=>preview},appT:x=>x,PROFILE_COUNTRY_CODES:['CU','US'],
  getProfileCountryName:x=>x==='CU'?'Cuba':'Estados Unidos',detectProfileCountryCode:x=>x.endsWith('Cuba')?'CU':'',
  stripCountryFromLocation:x=>x.replace(/, Cuba$/,''),
  DrexCloud:{auth:()=>({currentUser:{uid}}),database:()=>({ref:p=>({update:u=>{writes.push([p,{...u}]);return dbFail?Promise.reject(Error('offline')):Promise.resolve()}})})},
  localStorage:{getItem:k=>storage.get(k)??null,setItem(k,v){if(blocked)throw Error('storage disabled');storage.set(k,v)}}
});
vm.runInContext(html.slice(start,end),ctx);
(async()=>{
  const fields={country:'Cuba',countryCode:'CU',location:'La Habana, Cuba',city:'La Habana',bio:'No tocar'};
  assert.equal(await ctx.drexRetirePublicLocation({uid:'other'},fields),false);
  assert.equal(writes.length,0);
  blocked=true;assert.equal(await ctx.drexRetirePublicLocation({uid},fields),false);
  assert.equal(writes.length,0,'no cleanup if private storage could not be saved');
  blocked=false;dbFail=true;assert.equal(await ctx.drexRetirePublicLocation({uid},fields),false);
  assert.equal(ctx.drexPrivateLocationLabel(uid),'La Habana, Cuba');
  dbFail=false;assert.equal(await ctx.drexRetirePublicLocation({uid},fields),true);
  assert.deepEqual(writes.at(-1),['users/owner',{country:null,countryCode:null,location:null,city:null}]);
  const n=writes.length;
  assert.equal(ctx.drexSetPrivateLocation({uid},{countryCode:'US',city:'Houston'}),true);
  assert.equal(ctx.drexPrivateLocationLabel(uid),'Houston, Estados Unidos');
  assert.equal(writes.length,n,'private edits do not write to the network');
  uid='second';assert.equal(ctx.drexReadPrivateLocation('owner'),null);
  assert.equal(ctx.drexSetPrivateLocation({uid:'owner'},{countryCode:'CU'}),false);
  assert.equal(ctx.drexPrivateLocationLabel(uid),'Sin ubicación');
  console.log('OK: sin país público; guardado por cuenta en el dispositivo y retiro seguro de campos anteriores.');
})().catch(e=>{console.error(e);process.exitCode=1});
