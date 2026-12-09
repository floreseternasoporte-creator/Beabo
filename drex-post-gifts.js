(() => {
  "use strict";
  const catalog = [
    ["chisporbita","Chispórbita",20,"✧"],["lunacoral","Lunacoral",60,"☾"],
    ["cometaluz","Cometaluz",120,"☄"],["prismaleta","Prismaleta",240,"◇"],
    ["coronova","Coronova",500,"♕"],["orbitabismo","Orbitabismo",1000,"◉"]
  ].map(([id,name,coins,glyph])=>Object.freeze({id,name,coins,glyph,src:"assets/drex-gifts/"+id+".gif"}));
  Object.freeze(catalog);
  const byId = new Map(catalog.map(gift => [gift.id,gift]));
  const idOk = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  const preview = () => window.DREX_POST_GIFTS_PREVIEW === true;
  const tr = value => typeof window.appT === "function" ? window.appT(value) : value;
  const escape = value => String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const num = new Intl.NumberFormat("es");
  const giftIcon='<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7h4a2.5 2.5 0 1 0-2.4-3.2L12 7H8a2.5 2.5 0 1 1 2.4-3.2L12 7Zm0 0v14M4 12h16v9H4zm-1-5h18v5H3z"/></svg>';
  const sandboxAdapter=()=>{
    const adapter=window.DrexPostGiftsAdapter;
    return adapter?.mode==="sandbox"&&typeof adapter.send==="function"?adapter:null;
  };
  let dialog=null,origin=null,phase=null,selected=null,priorOverflow=null,motion=null,requestId=null,pending=false,feedback="",op=0;
  function newRequestId(){
    if(typeof crypto.randomUUID==="function")return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  }
  const css=[
   '.drex-post-gift-trigger{flex:none;color:var(--brand-indigo-text,var(--drex-brand,#3436b8))}',
   '.dpg-dialog{position:fixed;inset:auto 0 0;margin:0 auto;width:min(100%,34rem);height:55vh;height:clamp(21rem,55dvh,35rem);max-height:100dvh;max-width:100%;padding:0;border:1px solid var(--theme-border,#e1e5ed);border-radius:24px 24px 0 0;overflow:hidden;background:var(--theme-surface,#fff);color:var(--theme-text,#17223b);box-shadow:0 -18px 60px #0003;overscroll-behavior:contain}',
   '.dpg-dialog[open]{animation:dpg-rise .24s cubic-bezier(.2,.75,.2,1) both}.dpg-dialog::backdrop{background:#0c12266b;animation:dpg-veil .2s ease-out both}@keyframes dpg-rise{from{transform:translateY(28px);opacity:.48}to{transform:translateY(0);opacity:1}}@keyframes dpg-veil{from{opacity:0}to{opacity:1}}',
   '.dpg-root{height:100%;box-sizing:border-box;display:flex;flex-direction:column;min-height:0}.dpg-root [hidden]{display:none!important}',
   '.dpg-handle{display:block;margin:8px auto 1px;width:32px;height:4px;border-radius:8px;background:var(--theme-border,#d4d8e1);flex:none}',
   '.dpg-head{display:flex;align-items:center;justify-content:space-between;gap:9px;padding:3px 16px 10px;border-bottom:1px solid var(--theme-border,#e1e5ed);flex:none}.dpg-head h2{font-size:20px;line-height:1.18;font-weight:760;margin:0}.dpg-head p{font-size:12px;color:var(--theme-muted,#5a6474);margin:4px 0 0}',
   '.dpg-close{border:0;background:var(--theme-surface-subtle,#eef1f7);color:inherit;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;flex:none;font-size:23px;cursor:pointer}',
   '.dpg-main{padding:10px 16px 9px;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}.dpg-tag{display:inline-block;background:var(--theme-surface-subtle,#eef1f7);color:var(--brand-indigo-text,var(--theme-text,#202667));border:1px solid var(--theme-border,#e1e5ed);border-radius:7px;font-size:11px;font-weight:740;padding:3px 7px;margin:0 0 8px}',
   '.dpg-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.dpg-card{min-width:0;display:grid;grid-template-rows:clamp(29px,7.2vh,59px) auto auto;justify-items:center;align-items:center;gap:3px;padding:6px 3px;border:1px solid var(--theme-border,#e1e5ed);border-radius:13px;background:var(--theme-surface-subtle,#f4f5fb);color:inherit;text-align:center;cursor:pointer}',
   '.dpg-card[aria-pressed=true]{border-color:var(--drex-brand,#3d42c1);box-shadow:inset 0 0 0 1px var(--drex-brand,#3d42c1)}.dpg-art{height:100%;width:100%;display:grid;place-items:center;font-size:30px;color:var(--brand-indigo-text,#343dbb);position:relative}.dpg-art img{max-height:100%;max-width:100%;object-fit:contain;position:absolute}.dpg-art img:not([hidden]) + .dpg-glyph{visibility:hidden}.dpg-name{font-size:12px;line-height:1.13;font-weight:730;overflow-wrap:anywhere}.dpg-amount{font-size:11px;font-variant-numeric:tabular-nums;color:var(--theme-muted,#5a6474)}',
   '.dpg-foot{padding:8px 16px max(8px,env(safe-area-inset-bottom,0px));display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid var(--theme-border,#e1e5ed);flex:none}.dpg-status{min-width:0;overflow-wrap:anywhere;font-size:12px;line-height:1.3;color:var(--theme-muted,#5a6474)}.dpg-next{min-height:44px;border:0;background:var(--drex-brand,#353abd);color:#fff;padding:7px 12px;border-radius:11px;font-size:13px;font-weight:745;cursor:pointer;flex:none}.dpg-next:disabled{background:var(--theme-surface-subtle,#eef1f7);color:var(--theme-muted,#5a6474);cursor:default}',
   '.dpg-confirm{display:grid;align-content:center;justify-items:center;gap:8px;text-align:center;min-height:8rem;padding:4px 5px}.dpg-confirm strong{font-size:16px}.dpg-confirm p{font-size:13px;color:var(--theme-muted,#5a6474);margin:0;max-width:31ch}.dpg-back{min-height:44px;border:0;background:none;color:var(--brand-indigo-text,#3436b8);font-weight:680;font-size:12px;cursor:pointer}.dpg-root :focus-visible{outline:2px solid var(--brand-indigo-text,#3436b8);outline-offset:2px}',
   '@media(max-width:300px){.dpg-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.dpg-foot{padding-inline:10px}.dpg-next{padding-inline:7px}}@media(prefers-reduced-motion:reduce){.dpg-dialog[open],.dpg-dialog::backdrop{animation:none}.dpg-art img{display:none!important}.dpg-art .dpg-glyph{visibility:visible!important}}'
  ].join("");
  function bodyLock(){
    priorOverflow=[document.body.style.getPropertyValue("overflow"),document.body.style.getPropertyPriority("overflow")];
    document.body.style.setProperty("overflow","hidden");
  }
  function finish(){
    if(priorOverflow){
      if(priorOverflow[0])document.body.style.setProperty("overflow",...priorOverflow);
      else document.body.style.removeProperty("overflow");
      priorOverflow=null;
    }
    if(dialog)dialog.querySelectorAll(".dpg-art img").forEach(img=>{img.hidden=true;img.removeAttribute("src")});
    if(origin && origin.isConnected)origin.focus({preventScroll:true});
    origin=null; selected=null; phase=null;requestId=null;feedback="";pending=false;op++;
  }
  function reduceMotion(){return !!(motion && motion.matches)}
  function renderAnimation(){
    if(!dialog || !dialog.open)return;
    dialog.querySelectorAll(".dpg-art img").forEach(img=>{
      if(reduceMotion()){img.hidden=true;img.removeAttribute("src");return}
      img.src=img.dataset.src;
    });
  }
  function init(){
    if(dialog)return dialog;
    const style=document.createElement("style");style.id="dpg-style";style.textContent=css;document.head.append(style);
    dialog=document.createElement("dialog");dialog.className="dpg-dialog";
    dialog.setAttribute("aria-labelledby","dpg-title");dialog.setAttribute("aria-describedby","dpg-subtitle");
    dialog.innerHTML='<div class="dpg-root"><span class="dpg-handle" aria-hidden="true"></span><header class="dpg-head"><div><h2 id="dpg-title">'+escape(tr("Regalos para el creador"))+'</h2><p id="dpg-subtitle">'+escape(tr("Prueba la colección de regalos animados."))+'</p></div><button type="button" class="dpg-close" data-dpg-close aria-label="'+escape(tr("Cerrar"))+'">×</button></header><div class="dpg-main"><span class="dpg-tag">'+escape(tr("Modo de prueba · Sin cobros"))+'</span><div class="dpg-grid" role="group" aria-label="'+escape(tr("Catálogo de regalos"))+'">'+catalog.map(gift=>'<button type="button" class="dpg-card" data-dpg-gift="'+gift.id+'" aria-pressed="false"><span class="dpg-art" aria-hidden="true"><img alt="" draggable="false" data-src="'+gift.src+'" hidden><span class="dpg-glyph">'+gift.glyph+'</span></span><span class="dpg-name">'+gift.name+'</span><span class="dpg-amount">'+num.format(gift.coins)+' '+escape(tr("monedas"))+'</span></button>').join("")+'</div><div class="dpg-confirm" hidden><strong data-dpg-confirm-title></strong><p data-dpg-confirm-msg></p><button type="button" class="dpg-back" data-dpg-back hidden>'+escape(tr("Volver al catálogo"))+'</button></div></div><footer class="dpg-foot"><span class="dpg-status" aria-live="polite"></span><button type="button" class="dpg-next" data-dpg-next disabled>'+escape(tr("Revisar regalo"))+'</button></footer></div>';
    dialog.querySelectorAll(".dpg-art img").forEach(img=>{
      img.addEventListener("load",()=>{if(dialog.open&&!reduceMotion()&&img.hasAttribute("src"))img.hidden=false});
      img.addEventListener("error",()=>{img.hidden=true});
    });
    dialog.addEventListener("close",()=>{if(!dialog.open)finish()});
    dialog.addEventListener("cancel",e=>{if(pending)e.preventDefault()});
    dialog.addEventListener("click",e=>{
      if(pending)return;
      if(e.target===dialog || e.target.closest("[data-dpg-close]")){dialog.close();return}
      const card=e.target.closest("[data-dpg-gift]");
      if(card && phase==="select"){
        const gift=byId.get(card.dataset.dpgGift);
        if(!gift)return;
        if(gift.id!==selected?.id){requestId=null;feedback=""}
        selected=gift;paint();return;
      }
      if(e.target.closest("[data-dpg-back]") && phase==="confirm"){
        phase="select";feedback="";paint();dialog.querySelector('[data-dpg-gift="'+selected.id+'"]').focus();return;
      }
      if(e.target.closest("[data-dpg-next]") && selected) {
        if(phase==="done"){dialog.close();return}
        if(phase==="confirm"&&sandboxAdapter()){simulate();return}
        phase=phase==="confirm"?"select":"confirm";feedback="";
        paint();
        if(phase==="select")dialog.querySelector('[data-dpg-gift="'+selected.id+'"]').focus();
      }
    });
    if(typeof matchMedia==="function"){
      motion=matchMedia("(prefers-reduced-motion: reduce)");
      if(motion.addEventListener)motion.addEventListener("change",renderAnimation);
    }
    document.body.append(dialog);
    return dialog;
  }
  function paint(){
    const reviewing=phase==="confirm",done=phase==="done",usingAdapter=!!sandboxAdapter();
    dialog.querySelectorAll("[data-dpg-gift]").forEach(b=>b.setAttribute("aria-pressed",String(selected?.id===b.dataset.dpgGift)));
    dialog.querySelector(".dpg-grid").hidden=reviewing||done;
    dialog.querySelector(".dpg-confirm").hidden=!reviewing&&!done;
    dialog.querySelector("[data-dpg-confirm-title]").textContent=(reviewing||done)&&selected?selected.name+" · "+num.format(selected.coins)+" "+tr("monedas"):"";
    dialog.querySelector("[data-dpg-confirm-msg]").textContent=tr(done?"El regalo solo se registró en la prueba. No se descontó dinero ni saldo real.":usingAdapter?"Al confirmar, el regalo quedará registrado solo en la prueba. No se descontará saldo real.":"Esta vista es una prueba. No se enviará un regalo ni se descontarán monedas.");
    const back=dialog.querySelector("[data-dpg-back]");
    back.hidden=!reviewing||!usingAdapter;back.disabled=pending;
    const status=dialog.querySelector(".dpg-status");
    status.textContent=pending?tr("Simulando…"):feedback||(selected?num.format(selected.coins)+" "+tr("monedas"):tr("Elige un regalo"));
    const next=dialog.querySelector("[data-dpg-next]");
    next.disabled=!selected||pending;
    next.textContent=tr(done?"Listo":reviewing?(usingAdapter?"Simular envío":"Volver al catálogo"):"Revisar regalo");
    dialog.querySelector("[data-dpg-close]").disabled=pending;
  }
  async function simulate(){
    const adapter=sandboxAdapter(),postId=origin?.dataset.dpgPost;
    if(!preview()||!adapter||!idOk(postId)||!selected||pending)return;
    const ticket=++op;
    pending=true;feedback="";paint();
    let timer;
    try{
      requestId=requestId||newRequestId();
      const receipt=await Promise.race([adapter.send({postId,giftId:selected.id,requestId}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("timeout")),12000)})]);
      if(ticket!==op)return;
      if(receipt?.ok!==true)throw new Error("sandbox-failed");
      phase="done";
      feedback=tr("Simulación completada");
    }catch(_){
      if(ticket===op)feedback=tr("No se completó la prueba. Puedes reintentar.");
    }finally{
      clearTimeout(timer);
      if(ticket===op){pending=false;paint();dialog.querySelector("[data-dpg-next]").focus()}
    }
  }
  function buttonHTML(note,user){
    if(!preview()||!note||!user||!idOk(user.uid)||!idOk(note.id)||!idOk(note.authorId)||user.uid===note.authorId)return "";
    return '<button type="button" class="drex-action-icon drex-post-gift-trigger" data-dpg-post="'+note.id+'" data-dpg-author="'+note.authorId+'" aria-haspopup="dialog" aria-label="'+escape(tr("Ver regalos para esta publicación"))+'">'+giftIcon+'</button>';
  }
  document.addEventListener("click",e=>{
    if(!preview()||!e.target.closest)return;
    const trigger=e.target.closest("[data-dpg-post][data-dpg-author]");
    if(!trigger||!idOk(trigger.dataset.dpgPost)||!idOk(trigger.dataset.dpgAuthor))return;
    const d=init();
    if(d.open||typeof d.showModal!=="function")return;
    origin=trigger;phase="select";selected=null;requestId=null;feedback="";paint();
    try{d.showModal();bodyLock();d.querySelector(".dpg-main").scrollTop=0;renderAnimation();d.querySelector("[data-dpg-close]").focus()}catch(_){finish()}
  });
  window.DrexPostGifts=Object.freeze({catalog,buttonHTML});
})();
