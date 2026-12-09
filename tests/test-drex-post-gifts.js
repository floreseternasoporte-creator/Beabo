const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const repoRoot=path.resolve(__dirname,"..");
const moduleUnderTest=fs.readFileSync(path.join(repoRoot,"drex-post-gifts.js"),"utf8");
function el(){return {style:{},hidden:false,dataset:{},focus(){this.focused=true},attrs:{},setAttribute(k,v){this.attrs[k]=v},};}
function stage(){
 const nodes=new Map(), cards=[], images=[], ent={};
 ["chisporbita","lunacoral","cometaluz","prismaleta","coronova","orbitabismo"].forEach(id=>{const c=el();c.dataset.dpgGift=id;cards.push(c);nodes.set('[data-dpg-gift="'+id+'"]',c)});
 for(const s of ['.dpg-main','.dpg-grid','.dpg-confirm','[data-dpg-confirm-title]','[data-dpg-confirm-msg]','[data-dpg-back]','.dpg-status','[data-dpg-next]','[data-dpg-close]'])nodes.set(s,el());
 const dialog={...el(),open:false,addEventListener(n,f){ent[n]=f},querySelectorAll(q){return q.includes("img")?images:cards},querySelector(s){assert(nodes.has(s),s);return nodes.get(s)},showModal(){this.open=true;},close(){this.open=false;ent.close();}};
 let overflow="scroll";
 const doc={listener:null,head:{append(){}},body:{append(){},style:{getPropertyValue(){return overflow},getPropertyPriority(){return ""},setProperty(_,v){overflow=v},removeProperty(){overflow=""}}},createElement(t){return t==="dialog"?dialog:{}},addEventListener(_,cb){this.listener=cb}};
 const w={document:doc,window:null,crypto:{randomUUID:()=>"test-id-1"},setTimeout,clearTimeout};w.window=w;
 vm.runInNewContext(moduleUnderTest,w);
 const hit=(sel,target)=>({target:{closest:q=>q===sel?target:null}});
 const origin={...el(),isConnected:true,dataset:{dpgPost:"post_demo",dpgAuthor:"creator_demo"}};
 const render=()=>doc.listener(hit("[data-dpg-post][data-dpg-author]",origin));
 const click=(s,n=nodes.get(s))=>ent.click(hit(s,n));
 return {w,dialog,ent,origin,nodes,cards,render,click,overflow:()=>overflow};
}
async function main(){
 const a=stage(),m=a.w.DrexPostGifts,n={id:"post_demo",authorId:"creator_demo"},me={uid:"fan_demo"};
 assert.equal(m.buttonHTML(n,me),"");
 assert.equal(m.catalog.length,6);
 assert(m.catalog.every(x=>x.src==="assets/drex-gifts/"+x.id+".gif"&&x.coins>0));
 assert.equal(new Set(m.catalog.map(x=>x.name)).size,6);
 a.w.DREX_POST_GIFTS_PREVIEW=true;
 assert.match(m.buttonHTML(n,me),/aria-haspopup="dialog"/);
 assert.equal(m.buttonHTML(n,{uid:"creator_demo"}),"");
 assert.equal(m.buttonHTML({...n,id:'x"><svg'},me),"");
 a.render();assert.equal(a.dialog.open,true);assert.equal(a.overflow(),"hidden");
 const next="[data-dpg-next]",close="[data-dpg-close]";
 assert.equal(a.nodes.get(next).disabled,true);
 a.click("[data-dpg-gift]",a.cards[0]);assert.equal(a.cards[0].attrs["aria-pressed"],"true");
 a.click(next);assert.equal(a.nodes.get(next).textContent,"Volver al catálogo");
 a.click(next);assert.equal(a.nodes.get(next).textContent,"Revisar regalo");
 const requests=[];
 a.w.DrexPostGiftsAdapter={mode:"sandbox",send:async payload=>{requests.push(payload);if(requests.length===1)throw Error("offline");return{ok:true}}};
 a.click(next);assert.equal(requests.length,0);assert.equal(a.nodes.get(next).textContent,"Simular envío");
 a.click(next);assert.equal(requests.length,1);assert.equal(a.nodes.get(next).disabled,true);
 a.click(next);assert.equal(requests.length,1);
 await new Promise(r=>setTimeout(r,0));
 assert.match(a.nodes.get(".dpg-status").textContent,/reintentar/);
 a.click(next);await new Promise(r=>setTimeout(r,0));
 assert.equal(requests.length,2);assert.equal(requests[0].requestId,requests[1].requestId);
 assert.equal(requests[1].postId,"post_demo");assert.equal(requests[1].giftId,"chisporbita");
 assert.equal(a.nodes.get(next).textContent,"Listo");
 a.click(next);assert.equal(a.dialog.open,false);assert(a.origin.focused);assert.equal(a.overflow(),"scroll");
 a.w.DrexPostGiftsAdapter={mode:"live",send(){throw Error("must not call live")}};a.render();a.click("[data-dpg-gift]",a.cards[1]);a.click(next);assert.equal(a.nodes.get(next).textContent,"Volver al catálogo");a.click(close);
 const repo=fs.readFileSync(path.join(repoRoot,"index.html"),"utf8");
 assert.equal(repo.split('DrexPostGifts.buttonHTML(note,user)').length,2);
 assert.equal(repo.split('src="./drex-post-gifts.js"').length,2);
 assert.equal(repo.split('data-drex-defer="feed"').length,2);
 assert.equal(repo.split('\x24{drexViewsOwnBadgeForNote(note,user)}').length,2);
 console.log("Drex regalos: 6 gifts, disabled by default, validated post IDs, explicit confirmation, no calls to non-sandbox, retry key, focus and scroll; integration anchors unique.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
