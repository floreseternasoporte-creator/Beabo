'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const code=html.match(/<script>\s*\/\* Baro: chat inmediato[\s\S]*?\*\/([\s\S]*?)<\/script>/)[1];
const nodes=new Map(), stored=new Map(), timers=new Map(), intervals=new Map();
function element(id){
  const classes=new Set(id==='drex-ai-confirm'?['hidden']:[]);
  let children=[];
  const node={id,style:{},value:'',textContent:'',disabled:false,html:'',setAttribute(){},focus(){},
    classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},
    set innerHTML(x){this.html=x;children=[];},get innerHTML(){return this.html;},
    insertAdjacentHTML(_,x){this.html+=x;},
    append(...items){items.forEach(item=>this.appendChild(item));},
    appendChild(item){children.push(item);item.remove=()=>{children=children.filter(x=>x!==item);};},
    querySelector(sel){return children.find(x=>'.'+x.className===sel)||null;},
    querySelectorAll(){return id==='drex-ai-chips'?chips:[];}
  };
  return node;
}
const chips=[element('a'),element('b'),element('c')];
for(const id of ['support-modal','help-ai','drex-ai-confirm','drex-ai-thread','drex-ai-chips','drex-ai-agent','drex-ai-confirm-yes','drex-ai-input','drex-ai-send'])nodes.set(id,element(id));
let seq=0, uid='first', aiCalls=0, opened=[], tickets=[], lastPayload, aiReply, rejectTicket=false;
const tab={document:{getElementById:id=>nodes.get(id)||null,createElement:element},
  window:{DrexCloud:true}, localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},
  setTimeout:f=>{timers.set(++seq,f);return seq;},clearTimeout:k=>timers.delete(k),
  setInterval:f=>{intervals.set(++seq,f);return seq;},clearInterval:k=>intervals.delete(k),
  DrexCloud:{auth:()=>({currentUser:{uid}}),support:{
    aiChat:()=>{aiCalls++;return aiReply||Promise.resolve({reply:'Respuesta de Baro',escalate:true});},
    createTicket:(subject,message,meta)=>{opened.push(subject);lastPayload={message,meta};return rejectTicket?Promise.reject(Error('offline')):Promise.resolve({ticketId:'case-123'});},
    listMyTickets:()=>Promise.resolve(tickets)
  }}
};
const wait=()=>new Promise(r=>setImmediate(r));
vm.createContext(tab);vm.runInContext(code,tab);
const confirm=nodes.get('drex-ai-confirm'), input=nodes.get('drex-ai-input'), send=nodes.get('drex-ai-send'), thread=nodes.get('drex-ai-thread');
(async()=>{
  tab._drexSupportAIStart();
  assert.match(thread.innerHTML,/Hola, soy Baro/);assert.equal(send.disabled,true);
  input.value='No quiero hablar con un agente';input.oninput();assert.equal(send.disabled,false);
  tab._drexSupportAISubmit({preventDefault(){}});assert.equal(send.disabled,true);
  await wait();
  assert.equal(aiCalls,1);assert.equal(opened.length,0);
  assert.match(thread.innerHTML,/Respuesta de Baro/);assert(confirm.classList.contains('hidden'));
  aiReply=Promise.resolve({fallback:true});
  tab._drexSupportAISend('No se envían mis mensajes');await wait();
  assert.match(thread.innerHTML,/Si un mensaje no se envía/);
  tab._drexSupportAISend('Quiero hablar con un agente');
  assert(!confirm.classList.contains('hidden'));assert.equal(opened.length,0);
  tab._drexSupportAICancelTeam();tab._drexSupportAIConfirmTeam();
  assert.equal(opened.length,0);
  tab._drexSupportAIAskTeam();tab._drexSupportAIConfirmTeam();tab._drexSupportAIConfirmTeam();
  assert.equal(opened.length,1);assert.equal(lastPayload.meta.source,'ai-baro');
  await wait();
  assert.match(thread.innerHTML,/El equipo recibió/);
  tickets=[{ticketId:'case-123',status:'received',messages:[{from:'team',text:'Primera',at:'2026-12-15T20:00:00Z'},{from:'team',text:'Segunda',at:'2026-12-15T20:01:00Z'}]}];
  for(const f of intervals.values())f();await wait();
  for(const f of intervals.values())f();await wait();
  assert.equal((thread.innerHTML.match(/Primera/g)||[]).length,1);
  assert.equal((thread.innerHTML.match(/Segunda/g)||[]).length,1);
  tickets[0].status='resolved';
  for(const f of intervals.values())f();await wait();
  assert.equal(stored.has('drex_ai_support_ticket_first'),false);
  assert.match(thread.innerHTML,/como resuelta/);
  rejectTicket=true;
  tab._drexSupportAIAskTeam();tab._drexSupportAIConfirmTeam();await wait();
  assert.match(thread.innerHTML,/No pude confirmar el envío/);
  let late;
  aiReply=new Promise(r=>{late=r;});
  tab._drexSupportAISend('un mensaje privado');uid='second';tab._drexSupportAIStart();
  late({reply:'No debe aparecer'});await wait();
  assert.doesNotMatch(thread.innerHTML,/un mensaje privado|No debe aparecer/);
  assert.equal(tab._drexSupportAITicketId,'');
  console.log('OK: saludo inmediato, alternativa local, confirmación, envíos, respuestas y cambio de cuenta.');
})().catch(e=>{console.error(e);process.exitCode=1;});
