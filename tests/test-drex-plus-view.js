const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(require("node:path").join(__dirname,"../index.html"),"utf8");
const between = (left,right) => {
  const start=src.indexOf(left), end=src.indexOf(right,start+left.length);
  assert(start>=0&&end>start, "view code exists");
  return src.slice(start,end);
};
const plans=between("var PLUS_PLANS=", "var DREX_ADS_GLOBALLY_DISABLED").split("\n").slice(0).join("\n");
function setup(options={}) {
  let hidden=false, footHidden=true, checkout=null, matrix=null, lastStatus=null;
  const radios=["monthly","quarterly","semiannual","yearly"].map(value=>({value,checked:false}));
  const bill={};
  const doc={
    body:{}, readyState:"loading", addEventListener(){},
    getElementById(id){return ({ "plus-view": view,"plus-view-content":body,"plus-view-footer":foot,"plus-sticky-billed":bill})[id]||null},
    querySelectorAll(sel){return sel.includes("input")?radios:[]},
    querySelector(sel){return sel.includes("data-plus-benefits")?matrix:null},
  };
  const view={parentElement:doc.body,classList:{add(){hidden=true},remove(){hidden=false},contains(){return hidden}}};
  const details={open:false};
  const body={firstElementChild:null,_html:"",querySelector(sel){return sel.includes("data-plus-benefits")?matrix:this._html.includes("<details")?details:null},
    set innerHTML(html){this._html=html;this.firstElementChild=!!html;matrix=html.includes('data-plus-benefits="plans"')?{dataset:{}}:null},
    get innerHTML(){return this._html}};
  const foot={innerHTML:"",classList:{toggle(name,value){footHidden=value},add(){footHidden=true}}};
  const ctx={console,document:doc,window:{},getAppLanguage:()=>"es",t:s=>s,setTimeout,clearTimeout,
    PLUS_PLANS:Object.fromEntries(["monthly","quarterly","semiannual","yearly"].map((id,i)=>[id,{mode:"recurring",per:["mes","trimestre","semestre","año"][i]}])),
    PLUS_LADDER:["monthly","quarterly","semiannual","yearly","weekly"],PLUS_RECOMMENDED_PLAN:"yearly",
    PLUS_PROMO_ACTIVE:false,plusPromoCodeGet:()=>options.promo||null,plusPlanOrigPriceText:()=>"",
    plusAmountFor:id=>({monthly:499,yearly:4999})[id]||0,
    plusEffectivePrice:id=>({monthly:"$4.99",quarterly:"$12.99",semiannual:"$24.99",yearly:"$49.99"})[id],
    plusPlanAvailable:id=>id!=="weekly",plusPlanTier:id=>({monthly:1,quarterly:2,semiannual:3,yearly:4})[id],
    plusFeatureTier:f=>f==="no_ads"?1:4,
    plusBenefits:()=>[{f:"no_ads",ic:"noads",title:"Sin anuncios",desc:"Navega sin anuncios"},{f:"analytics",ic:"chart",title:"Analíticas",desc:"Estadísticas avanzadas"}],
    plusIconSVG:()=>"",plusFmtDate:()=>"8 de enero",renderPlusThemesRow(){},
    plusSubscribe:id=>{checkout=id},DrexCloud:{auth:()=>({currentUser:options.signedOut?null:{uid:"test"}})},
    DrexPlus:{isConfigured:()=>options.configured!==false,refresh:async force=>{
      ctx.forced=force;
      if(options.refresh)lastStatus=await options.refresh();
      else lastStatus=options.status||{active:false};return lastStatus;
    },status:()=>lastStatus,_lastStatusCheckFailed:!!options.statusFailed,trialPlan:()=>null,
    verifiedActive:()=>!!lastStatus?.active&&!lastStatus.cancelAtPeriodEnd&&lastStatus.status!=="past_due",
    hasAccess:f=>!!lastStatus?.active&&!lastStatus.cancelAtPeriodEnd&&lastStatus.status!=="past_due"&&f==="no_ads"}
  };
  vm.createContext(ctx);
  vm.runInContext(between("function plusPlanName(","function plusPlanBadge(")+between("var _plusSelectedPlan=","function toggleComposerHdUploads(")+between("var _plusViewRenderId=","function drexPayNetDiag(")+between("function plusEscText(","function drexStripeAppearance("),ctx);
  return {ctx,body,foot,bill, details,radios,get matrix(){return matrix},get hidden(){return footHidden},get checkout(){return checkout}};
}
(async()=>{
  const visitor=setup({promo:{code:"EXAMPLE",pct:10}});
  await visitor.ctx.renderPlusView();
  assert.match(visitor.body.innerHTML, /<h1>Drex<span>\+<\/span><\/h1>/);
  assert.equal((visitor.body.innerHTML.match(/type="radio"/g)||[]).length,4);
  assert.doesNotMatch(visitor.body.innerHTML,/value="weekly"/);
  assert.match(visitor.body.innerHTML,/value="monthly"[^>]* checked/);
  assert.match(visitor.body.innerHTML,/17% menos que el mensual/);
  assert.match(visitor.foot.innerHTML,/\$4\.99 al mes/);
  assert.match(visitor.body.innerHTML,/Código EXAMPLE aplicado/);
  assert.match(visitor.body.innerHTML,/Analíticas[\s\S]*No incluido/);
  visitor.details.open=true;
  visitor.ctx.plusSelectPlan("yearly");
  assert.equal(visitor.bill.textContent,"$49.99 al año");
  assert.equal(visitor.radios.find(x=>x.value==="yearly").checked,true);
  assert.match(visitor.matrix.innerHTML,/Analíticas[\s\S]*dp-on">Incluido/);
  assert.equal(visitor.details.open,true);
  visitor.ctx.plusSelectPlan("weekly");
  visitor.ctx.plusSubscribeSelected();
  assert.equal(visitor.checkout,"yearly");

  const member=setup({status:{active:true,plan:"monthly",currentPeriodEnd:1}});
  await member.ctx.renderPlusView();
  assert.match(member.body.innerHTML,/Miembro activo/);
  assert.match(member.body.innerHTML,/plusManage\(\)/);
  assert.match(member.body.innerHTML,/plusRestore\(\)/);
  assert.match(member.body.innerHTML,/openPaymentsView\(\)/);
  assert.match(member.body.innerHTML,/Analíticas[\s\S]*No activo/);
  assert.equal(member.hidden,true);
  assert.match(member.body.innerHTML,/Ver planes y ofertas/);
  assert.match(member.body.innerHTML,/type="radio"/);
  assert.doesNotMatch(member.foot.innerHTML,/Continuar al pago/);
  const cancelled=setup({status:{active:true,plan:"monthly",cancelAtPeriodEnd:true}});
  await cancelled.ctx.renderPlusView();
  assert.match(cancelled.body.innerHTML,/Los beneficios están desactivados/);
  assert.equal(cancelled.hidden,true);
  const overdue=setup({status:{active:false,status:"past_due",plan:"monthly"}});
  await overdue.ctx.renderPlusView();
  assert.match(overdue.body.innerHTML,/Pago pendiente/);
  assert.equal(overdue.hidden,true);
  assert.match(overdue.body.innerHTML,/Ver planes y ofertas/);
  assert.doesNotMatch(overdue.foot.innerHTML,/Continuar al pago/);
  const ended=setup({status:{active:false,status:"canceled",plan:"monthly"}});
  await ended.ctx.renderPlusView();
  assert.match(ended.body.innerHTML,/type="radio"/);
  assert.match(ended.foot.innerHTML,/Continuar al pago/);
  const failed=setup({statusFailed:true});
  await failed.ctx.renderPlusView(true);
  assert.equal(failed.ctx.forced,true);
  assert.match(failed.body.innerHTML,/No pudimos comprobar tu membresía/);
  assert.match(failed.body.innerHTML,/renderPlusView\(true\)/);
  assert.match(failed.foot.innerHTML,/plusSubscribeSelected\(\)/);
  assert.match(failed.body.innerHTML,/type="radio"/);
  assert.equal(failed.hidden,false);
  failed.ctx.plusSelectPlan("yearly");
  assert.equal(failed.bill.textContent,"$49.99 al año");
  assert.equal(failed.checkout,null);
  const offline=setup({configured:false});
  await offline.ctx.renderPlusView();
  assert.match(offline.body.innerHTML,/type="radio"/);
  assert.match(offline.foot.innerHTML,/disabled>Pago no disponible/);
  let resolve;
  const slow=setup({refresh:()=>new Promise(r=>{resolve=r})});
  const pending=slow.ctx.renderPlusView();
  assert.match(slow.body.innerHTML,/type="radio"/);
  assert.equal(slow.hidden,true);
  const initial=slow.body.innerHTML;
  slow.ctx.closePlusView();
  resolve({active:false});
  await pending;
  assert.equal(slow.body.innerHTML,initial);
  assert.equal(slow.hidden,true);
  const scripts=[...src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(m=>!/\bsrc=|type="(?:module|application\/[^"]+)"/.test(m[1]));
  for (const [,attrs,script] of scripts) new vm.Script(script,{filename:"inline "+attrs});
  console.log("Drex+ · planes, precio, beneficios, gestión, error y cierre comprobados");
})().catch(e=>{console.error(e);process.exitCode=1});
