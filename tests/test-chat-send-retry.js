'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
let html=fs.readFileSync(process.argv[2]||path.join(__dirname,'../index.html'),'utf8');
if(process.argv[3]){for(const [old,next] of JSON.parse(fs.readFileSync(process.argv[3],'utf8'))){assert.equal(html.split(old).length,2);html=html.replace(old,()=>next)}}
const read=(a,b)=>{const i=html.indexOf(a);assert(i>=0);const j=html.indexOf(b,i+a.length);assert(j>i);return html.slice(i,j)};
const code=read('const _drexChatOutbox=new Map();','var _chatFloodAt={};')+read('async function _pushOptimisticChatMessage(','let activeReactionMsgId=');
const writes=[], stored=new Map(), visible=[], previews=[], cleanup=[], saved=[];
const context={window:{_drexChatSending:true},DrexCloud:{auth:()=>({currentUser:{uid:'me'}})}, currentChatRoomId:'A',
document:{getElementById:id=>id==='chat-room-messages'?{appendChild:r=>{visible.push(r);r.isConnected=true}}:id==='chat-room-input'?{value:''}:null,createElement:()=>({})},
clearChatReply:()=>cleanup.push('reply'),clearChatDraft:()=>cleanup.push('draft'),clearChatFileAttachment:()=>cleanup.push('file'),clearChatPhotoAttachment:()=>cleanup.push('photo'),markChatRoomRead(){},
chatMessagesMemoryCache:new Map(),_persistChatMessages:(cid,m)=>saved.push([cid,m.length]),
showMiniToast(){},appT:x=>x,updateChatConversationPreview:(preview,payload,opts)=>{previews.push(opts.conversationId);return Promise.resolve()},
chatFileAttachments:[],chatPhotoAttachments:[],_releaseChatFileRefsOfMsg:()=>{throw new Error('must retain uncertain delivery attachments')},
sendChatMessage:()=>{throw new Error('call tested sender explicitly')},
};
const c=vm.createContext(context);
vm.runInContext(code+'\nglobalThis.sendRetry=_pushOptimisticChatMessage;globalThis.outbox=_drexChatOutbox;globalThis.restore=drexChatRestoreFailedSends;',c);
const me={uid:'me'};
function state(id, mode){
  const status={replaceChildren(){},append(...nodes){this.nodes=nodes}};
  const node={isConnected:false,classList:{add(){}},querySelector:()=>status};
  return {messageId:id,tempMsgId:'opt-'+id,node,conversationId:'A',recipientId:'friend',isGroup:false,lastMessage:'test',text:'test',fileMetas:[],imageUrls:[],payload:{senderId:'me',text:'test',files:[{fileId:'file'}]},msgRef:{
    async set(p){writes.push([id,p]);if(mode==='before'&&writes.filter(x=>x[0]===id).length===1)throw Error('disconnected');stored.set(id,p);if(mode==='after')throw Error('ack lost')},
    async once(){return {exists:()=>stored.has(id),val:()=>stored.get(id)}}}};
}
(async()=>{
  const a=state('same-key','before');context.chatMessagesMemoryCache.set('A',[{id:a.messageId}]);
  await c.sendRetry(me,a,false);assert(c.outbox.has('same-key'));assert.equal(visible.length,1);
  assert.deepEqual(saved,[['A',0]]);assert.equal(a.node.querySelector().nodes[1].textContent,'Reintentar');
  context.currentChatRoomId='B';await c.sendRetry(me,a,true);assert.equal(writes.length,1);
  c.restore();assert.equal(visible.length,1);
  context.currentChatRoomId='A';await c.sendRetry(me,a,true);assert.equal(writes.length,2);
  assert.equal(writes[0][0],writes[1][0]);assert.strictEqual(writes[0][1],writes[1][1]);assert(!c.outbox.has('same-key'));
  assert.equal(cleanup.length,4);assert.deepEqual(previews,['A']);
  const b=state('ack-lost','after');await c.sendRetry(me,b,false);assert(c.outbox.has('ack-lost'));
  await c.sendRetry(me,b,true);assert.equal(writes.filter(x=>x[0]==='ack-lost').length,1);
  assert(!c.outbox.has('ack-lost'));assert.deepEqual(previews,['A','A']);assert.equal(stored.size,2);
  console.log('OK: reintento seguro, misma clave, confirmación tardía, adjuntos intactos y aislamiento entre chats.');
})().catch(e=>{console.error(e);process.exitCode=1});
