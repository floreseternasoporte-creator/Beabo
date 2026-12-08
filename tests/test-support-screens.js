'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8'),s=read('index.html');
assert.equal(s,read('404.html'));
const home=s.slice(s.indexOf('id="help-home"'),s.indexOf('id="help-center"'));
for(const label of ['Centro de ayuda','Mis solicitudes','Informar de un problema'])assert(home.includes(label));
assert(!s.includes('id="drex-support-fab"'));
assert(s.includes('"help-support","help-compose","help-case"'));
const elements={},nav=[],sent=[],paint=[];
function root(id){
  let markup='';
  return elements[id]={dataset:{},get innerHTML(){return markup},set innerHTML(v){
    markup=v;paint.push(id);
    for(const m of v.matchAll(/id="((?:drex-support|drex-case)[-\w]+)"/g)){
      const name=m[1];if(elements[name])elements[name].isConnected=false;
      elements[name]={value:'',isConnected:true};
    }
  },querySelector(sel){return elements[sel.slice(1)]||null;}};
}
root('drex-support-list-root');root('drex-support-root');root('drex-case-root');
let fail=true,replyFails=true;const replies=[];
const c=vm.createContext({document:{getElementById:id=>elements[id]||null},window:{DrexCloud:true},_hp:x=>x,_helpLang:()=> 'es',
  _helpNavGo:v=>nav.push(v),_helpNavStack:[],setInterval:()=>1,clearInterval(){},
  localStorage:{getItem:()=>null,setItem(){}},
  DrexCloud:{auth:()=>({currentUser:{uid:'qa'}}),support:{isOwner:()=>false,listMyTickets:()=>Promise.resolve([]),createTicket:(subject,message,meta)=>{
    sent.push({subject,message,category:meta.category});
    return fail?Promise.reject(Error('offline')):Promise.resolve({ticketId:'qa-ticket',subject,category:meta.category,status:'received',messages:[{from:'user',text:message}]});
  },replyToTicket:(ticketId,text)=>{
    replies.push({ticketId,text});
    return replyFails?Promise.reject(Error('offline')):Promise.resolve({ticketId,subject:'Ayuda',category:'messages',status:'reviewing',messages:[{from:'user',text,at:'2026-12-07T10:00:00Z'}]});
  }}}
});
const a=s.indexOf('function _drexSupportEsc'),b=s.indexOf('const DREX_HELP_CHEV',a);assert(a>0&&b>a);vm.runInContext(s.slice(a,b),c);
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
  c.openSupportCompose('other');assert.equal(nav.at(-1),'help-compose');
  const form=elements['drex-support-root'].innerHTML;
  assert(form.includes('<form')&&form.includes('label for="drex-support-topic"')&&form.includes('Asunto (opcional)'));
  assert(!form.includes('id="drex-support-cases"'));
  const message=elements['drex-support-message'];message.value='La pantalla deja de cargar al abrirla.';
  const before=paint.length;c.selectSupportCategory('messages');assert.equal(paint.length,before);assert.match(message.value,/pantalla/);
  c.submitSupportCase();c.submitSupportCase();await tick();
  assert.equal(sent.length,1);assert.equal(sent[0].category,'messages');
  assert.match(message.value,/pantalla/);assert.match(elements['drex-support-form-msg'].textContent,/No se pudo/);
  fail=false;c.submitSupportCase();await tick();assert.equal(message.value,'');
  assert.match(elements['drex-support-success'].innerHTML,/Caso recibido/);
  c.openSupportCase('qa-ticket');assert.match(elements['drex-case-root'].innerHTML,/La pantalla deja/);
  elements['drex-case-reply'].value='Esto sigue pasando.';
  c._drexSupportRenderCase();assert.equal(elements['drex-case-reply'].value,'Esto sigue pasando.');
  const thread=elements['drex-case-root'].innerHTML;
  assert.match(thread,/<textarea id="drex-case-reply" rows="1"/);
  assert.match(thread,/role="log"/);
  const sample=c._drexSupportThreadHtml([
    {from:'team',text:'Primer mensaje',at:'2026-12-07T10:00:00Z'},
    {from:'team',text:'Seguimiento',at:'2026-12-07T12:00:00Z'},
    {from:'user',text:'<mensaje>',at:'2026-12-08T12:00:00Z'}
  ]);
  assert.equal((sample.match(/class="drex-case-day"/g)||[]).length,2);
  assert.equal((sample.match(/class="drex-case-sender"/g)||[]).length,2);
  assert.match(sample,/&lt;mensaje&gt;/);
  c.submitCaseReply();c.submitCaseReply();await tick();
  assert.equal(replies.length,1);
  assert.equal(elements['drex-case-reply'].value,'Esto sigue pasando.');
  assert.match(elements['drex-case-msg'].textContent,/No se envió/);
  replyFails=false;c.submitCaseReply();await tick();
  assert.equal(replies.length,2);
  assert.equal(elements['drex-case-reply'].value,'');
  c.openSupportCases();await tick();assert.equal(nav.at(-1),'help-support');
  assert(!elements['drex-support-list-root'].innerHTML.includes('<textarea'));
  assert.match(elements['drex-support-cases'].innerHTML,/Aún no tienes solicitudes/);
  console.log('OK: accesos separados, formulario conserva texto, error y envío simulados, detalle y borrador de respuesta.');
})().catch(e=>{console.error(e);process.exitCode=1});
