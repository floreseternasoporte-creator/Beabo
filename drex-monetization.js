(function (root) {
  "use strict";
  var STATES = ["unavailable", "ineligible", "eligible", "active"];
  var money = function (minor, currency) {
    if (!Number.isSafeInteger(minor) || minor < 0 || currency !== "coins") return "—";
    return new Intl.NumberFormat("es").format(minor) + (minor===1?" moneda":" monedas");
  };
  function normalize(data, expectedUid) {
    if (!data || data.uid !== expectedUid || data.sandbox !== true || !STATES.includes(data.state)) throw new Error("invalid-account-state");
    var earnings = data.state === "active" && data.earnings && typeof data.earnings === "object" ? data.earnings : {};
    var asOf = typeof earnings.asOf === "string" && /^\d{4}-\d\d-\d\dT/.test(earnings.asOf) ? new Date(earnings.asOf) : null;
    return {
      state:data.state,
      reason:typeof data.reason === "string" ? data.reason.trim().slice(0,200) : "",
      estimated:money(earnings.estimatedMinor, earnings.currency),
      pending:money(earnings.pendingMinor, earnings.currency),
      payable:earnings.payableMinor===0?money(0,earnings.currency):"—",
      asOf:asOf&&!Number.isNaN(asOf.valueOf()) ? new Intl.DateTimeFormat("es", {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).format(asOf) : ""
    };
  }
  if (typeof module === "object" && module.exports) {
    module.exports = {normalize:normalize, money:money};
    return;
  }
  var doc = root.document;
  var previewPath="./tools/drex-post-gifts-preview.html";
  try{
    var scriptUrl=doc.currentScript?.src;
    if(scriptUrl&&new URL(scriptUrl).origin===root.location.origin)previewPath=new URL(previewPath,scriptUrl).href;
  }catch(_){}
  var dialog, status, panel, eligibility, trigger, request, generation = 0, current, shownUid, authUnsubscribe, activating = false;
  function node(tag, cls, value) {
    var n=doc.createElement(tag); if(cls)n.className=cls;if(value!==undefined)n.textContent=value;return n;
  }
  function action(label, fn, cls) {
    var button=node("button", cls||"dmon-action", label);button.type="button";
    button.addEventListener("click", fn);return button;
  }
  function accountUid() {
    try {
      var u = typeof DrexCloud !== "undefined" ? DrexCloud.auth().currentUser : null;
      return u && typeof u.uid === "string" ? u.uid : "";
    } catch (_) { return ""; }
  }
  function adapter() {
    if(root.DREX_POST_GIFTS_SANDBOX !== true)return null;
    var a=root.DrexMonetizationAdapter;
    return a&&typeof a.getAccount==="function"&&typeof a.activate==="function"?a:null;
  }
  function stop() {
    ++generation;if(request)request.abort();request=null;current=null;activating=false;
    if(typeof authUnsubscribe==="function")authUnsubscribe();authUnsubscribe=null;shownUid="";
    panel?.replaceChildren();
    if(status)status.textContent="";
    if(eligibility)eligibility.textContent="";
    trigger?.focus();trigger=null;
  }
  function attach() {
    if (dialog) return;
    dialog=node("dialog","dmon-dialog");dialog.setAttribute("aria-labelledby","dmon-title");
    var head=node("header","dmon-head"), close=action("Cerrar",()=>dialog.close(),"dmon-close");
    var title=node("h2","","Monetización");title.id="dmon-title";head.append(title,close);
    var body=node("div","dmon-body"), intro=node("section","dmon-hero"), eyebrow=node("p","dmon-eyebrow","HERRAMIENTAS PARA CREADORES");
    var h=node("h3","","Regalos en tus publicaciones"), badge=node("span","dmon-badge","Modo de prueba · sin dinero real");
    intro.append(badge,eyebrow,h,node("p","","Así funciona el reparto por cada regalo. La prueba no usa tu saldo ni tu cuenta real."));
    var split=node("div","dmon-split");
    for (var role of ["Para ti","Para Drex"]) {
      var part=node("div"), amount=node("strong","","50%"), label=node("span","",role);part.append(amount,label);split.append(part);
    }
    intro.append(split);
    status=node("p","dmon-status");status.setAttribute("role","status");
    eligibility=node("section","dmon-state");panel=node("section","dmon-panel");
    body.append(intro,status,eligibility,panel);dialog.append(head,body);doc.body.append(dialog);
    dialog.addEventListener("close",stop);
  }
  function amountCard(title, value, description) {
    var card=node("div","dmon-amount");card.append(node("dt","",title),node("dd","",value),node("dd","dmon-explainer",description));return card;
  }
  function show(view) {
    current=view;eligibility.replaceChildren();panel.replaceChildren();
    var state=view.state, title="", copy="";
    if(state==="preview"){title="Prueba los regalos en Drex";copy="Abre la demo con dos cuentas ficticias: una activa los regalos y la otra envía uno. Todavía no puedes recibir pagos en tu cuenta de Drex.";}
    else if(state==="signin"){title="Inicia sesión";copy="Consulta la monetización desde tu cuenta de Drex.";}
    else if(state==="loading"){title="Revisando tu cuenta";copy="Consultando los requisitos de monetización.";}
    else if(state==="error"){title="No pudimos consultar tu cuenta";copy="Inténtalo de nuevo para comprobar tu estado.";}
    else if(state==="unavailable"){title="Monetización todavía no disponible";copy="Por ahora no puedes activar regalos ni recibir pagos desde aquí.";}
    else if(state==="ineligible"){title="Tu cuenta aún no es elegible";copy="Cuando tu cuenta cumpla los requisitos, aquí podrás activar los regalos.";}
    else if(state==="confirm"){title="¿Activar los regalos?";copy="Si confirmas, tu cuenta podrá recibir regalos de prueba. El reparto en la prueba es 50% para ti y 50% para Drex. No se harán cobros ni retiros.";}
    else if(state==="eligible"){title="Tu cuenta es elegible";copy="Activa la prueba para recibir regalos simulados en publicaciones elegibles.";}
    else if(state==="active"){title="Regalos de prueba activados";copy="Consulta tus ganancias de prueba. No son dinero real.";}
    eligibility.append(node("h3","",title),node("p","",view.reason||copy));
    if(state==="preview"){
      var link=node("a","dmon-action dmon-preview-link","Abrir demostración");
      link.href=previewPath;eligibility.append(link);
    }
    if(state==="error")eligibility.append(action("Reintentar",loadAccount));
    if(state==="eligible")eligibility.append(action("Activar monetización",()=>{show({state:"confirm",previous:view});eligibility.querySelector(".dmon-action")?.focus()}));
    if(state==="confirm")eligibility.append(action("Confirmar activación",()=>activate(view.previous)),action("Cancelar",()=>{show(view.previous);eligibility.querySelector("button")?.focus()},"dmon-secondary"));
    if(state==="active"){
      var amounts=node("dl","dmon-amounts");
      amounts.append(amountCard("Ganancias estimadas",view.estimated,"Tu parte estimada de los regalos de prueba. Puede cambiar."),
        amountCard("Pendiente",view.pending,"Importe simulado todavía pendiente."),
        amountCard("Disponible para retirar",view.payable,"El modo de prueba no permite retirar dinero."));
      panel.append(node("h3","","Tus ganancias"),amounts);
      if(view.asOf)panel.append(node("p","dmon-updated","Datos del "+view.asOf+" (UTC)"));
      panel.append(action("Actualizar",loadAccount,"dmon-secondary"));
    }
  }
  function begin() {
    if(request)request.abort();
    request=new AbortController();
    return {id:++generation, signal:request.signal, uid:accountUid()};
  }
  function fresh(task) {
    return !!(dialog.open&&task.id===generation&&task.uid===accountUid()&&!task.signal.aborted);
  }
  async function loadAccount() {
    var a=adapter(), task=begin();
    activating=false;shownUid=task.uid;status.textContent="";
    if(!a){show({state:"preview"});return;}
    if(!task.uid){show({state:"signin"});return;}
    show({state:"loading"});
    try{
      var next=normalize(await a.getAccount({signal:task.signal}),task.uid);
      if(fresh(task))show(next);
    }catch(_){if(fresh(task))show({state:"error"});}
  }
  async function activate(previous) {
    if(activating||current?.state!=="confirm")return;
    if(shownUid!==accountUid()){loadAccount();return;}
    var a=adapter(), task=begin();
    if(!task.uid||!a){loadAccount();return;}
    activating=true;
    for(var b of eligibility.querySelectorAll("button"))b.disabled=true;
    status.textContent="Activando monetización…";
    try{
      var next=normalize(await a.activate({signal:task.signal}),task.uid);
      if(!fresh(task))return;
      show(next);
      status.textContent=next.state==="active"?"Monetización activada.":"La activación no se completó.";
    }catch(_){
      if(fresh(task)){
        show(previous);status.textContent="No pudimos confirmar la activación. Actualiza el estado antes de volver a intentar.";
        eligibility.replaceChildren(node("h3","","Activación sin confirmar"),action("Consultar estado",loadAccount));
      }
    }finally{if(task.id===generation)activating=false;}
  }
  root.openDrexMonetization=function (source) {
    attach();
    if(dialog.open)return;
    trigger=source||doc.activeElement;
    if(typeof dialog.showModal!=="function"){root.location.assign(previewPath);return;}
    dialog.showModal();
    loadAccount();
    try{
      var auth=typeof DrexCloud!=="undefined"?DrexCloud.auth():null;
      if(typeof auth?.onAuthStateChanged==="function")authUnsubscribe=auth.onAuthStateChanged(()=>{
        if(dialog.open&&shownUid!==accountUid())loadAccount();
      });
    }catch(_){}

  };
})(typeof window !== "undefined" ? window : globalThis);

