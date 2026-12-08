const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const {join}=require("node:path");
const src=fs.readFileSync(join(__dirname,"../index.html"),"utf8");
const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j)};
const storage={self:"default",other:"oceano",basic:"indigo",slow:"galaxia"};
const states={self:true,allowOther:true,failWrite:false};
const toasts=[],writes=[];
const node=()=>({
 attrs:{},vars:{},style:{setProperty(k,v){this.owner.vars[k]=v},removeProperty(k){delete this.owner.vars[k]}},
 setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}
});
const own=node(),author=node();own.style.owner=own;author.style.owner=author;
const userPhoto={src:"sample-cover.jpg"};
let finishSlow;
const ctx={t:s=>s,plusViewText:s=>s,plusEscText:s=>s,plusViewIcon:()=>"",plusToast:s=>toasts.push(s),gated:0,
 plusGate:()=>{ctx.gated++;return false},currentViewedAuthorId:null,DrexPlus:{hasAccess:()=>states.self},
 drexPlusPublicBenefitsOn:async()=>states.allowOther,
 document:{getElementById:id=>({"my-profile-cover":own,"author-profile-cover":author,"my-profile-cover-img":userPhoto})[id]||null},
 DrexCloud:{auth:()=>({currentUser:{uid:"self"}}),database:()=>({ref:path=>{
  assert.match(path,/^users\/[^/]+\/profileTheme$/);
  const uid=path.split("/")[1];
  return {once:async()=>uid==="slow"?new Promise(resolve=>finishSlow=()=>resolve({val:()=>storage.slow})):{val:()=>storage[uid]},
   set:async id=>{if(states.failWrite)throw Error("offline");writes.push(id);storage[uid]=id}};
 }})}
};
vm.createContext(ctx);
vm.runInContext(slice("var PLUS_PROFILE_THEMES=","function openPaymentsView("),ctx);
(async()=>{
 assert.equal(await ctx.setPlusProfileTheme("oceano"),true);
 assert.equal(own.attrs["data-drex-theme"],"oceano");
 assert.match(own.vars["--dp-cover-art"],/radial-gradient.*linear-gradient/);
 assert.equal(userPhoto.src,"sample-cover.jpg");
 assert.equal(toasts.pop(),"Tema aplicado");
 assert.deepEqual(writes,["oceano"]);
 own.removeAttribute("data-drex-theme");
 await ctx.applyPlusProfileTheme();
 assert.equal(own.attrs["data-drex-theme"],"oceano","opening the profile paints the saved theme again");
 states.failWrite=true;
 assert.equal(await ctx.setPlusProfileTheme("galaxia"),false);
 assert.equal(own.attrs["data-drex-theme"],"oceano");
 assert.match(toasts.pop(),/No se pudo guardar/);
 states.failWrite=false;
 states.self=false;
 assert.equal(await ctx.setPlusProfileTheme("galaxia"),false);
 assert.equal(ctx.gated,1);
 assert.deepEqual(writes,["oceano"]);
 await ctx.applyPlusProfileTheme();
 assert.equal(own.attrs["data-drex-theme"],undefined,"ineligible premium theme stops applying");
 assert.equal(await ctx.setPlusProfileTheme("indigo"),true);
 assert.equal(await ctx.setPlusProfileTheme("default"),true);
 assert.equal(own.vars["--dp-cover-edge"],undefined);
 assert.equal(userPhoto.src,"sample-cover.jpg");
 ctx.currentViewedAuthorId="other";
 await ctx.applyAuthorProfileTheme("other");
 assert.equal(author.attrs["data-drex-theme"],"oceano");
 states.allowOther=false;
 await ctx.applyAuthorProfileTheme("other");
 assert.equal(author.attrs["data-drex-theme"],undefined);
 states.allowOther=true;
 ctx.currentViewedAuthorId="slow";
 const old=ctx.applyAuthorProfileTheme("slow");
 ctx.currentViewedAuthorId="basic";
 await ctx.applyAuthorProfileTheme("basic");
 finishSlow();await old;
 assert.equal(author.attrs["data-drex-theme"],"indigo","late reads don't repaint the next profile");
 assert.match(src,/\.xp-cover\[data-drex-theme\]::after\{[^}]+pointer-events:none/);
 assert.match(src,/\.dp-plan-mark\{display:none/);
 assert.match(src,/\.dp-plan input:checked~\.dp-plan-mark\{display:inline-flex\}/);
 assert.match(src,/dp-plan-featured/);
 console.log("Drex+ themes: save, reload, unsuccessful save, cover photo, access and visitor race all passed");
})().catch(e=>{console.error(e);process.exitCode=1});

