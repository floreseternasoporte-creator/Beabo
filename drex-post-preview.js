(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const dialog = get('drex-post-preview');
  const trigger = get('drex-post-preview-trigger');
  const close = get('drex-post-preview-close');
  const composer = get('note-creation-fullscreen');
  const input = get('note-content-fullscreen');
  const media = get('drex-preview-attachments');
  if (!composer || !input || !media || !trigger || !close || !dialog || typeof dialog.showModal !== 'function') return;
  const tr = key => typeof appT === 'function' ? appT(key) : key;
  const editText = {es:'Volver a editar', en:'Back to editing', zh:'返回编辑', pt:'Voltar à edição', fr:'Reprendre la modification', ja:'編集に戻る', ko:'편집으로 돌아가기'};
  const localUrls = [];
  let currentMedia = [];
  let frame = 0;
  let observer;

  function safeImage(src) {
    return /^(?:https?:\/\/|blob:|data:image\/)/i.test(src || '') ? src : '';
  }

  function label(id, value) {
    const el = get(id);
    const next = value || '';
    if (el.textContent !== next) el.textContent = next;
    el.hidden = !next;
  }

  function cleanMedia() {
    media.querySelectorAll('video,audio').forEach(player => {
      player.pause();
      player.removeAttribute('src');
    });
    media.replaceChildren();
    localUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
    currentMedia = [];
  }

  function readMedia() {
    const list = [];
    const images = [...(get('preview-grid-fullscreen')?.querySelectorAll('img') || [])];
    const files = typeof notePostImageFiles === 'undefined' ? [] : notePostImageFiles;
    const alt = get('note-image-alt')?.value.trim() || '';
    if (files.length) {
      files.forEach((file, index) => {
        const thumb = safeImage(images[index]?.getAttribute('src'));
        list.push({kind:'img', source:thumb || file, label:files.length === 1 && alt ? alt : tr('Foto') + ' ' + (index + 1)});
      });
    } else if (!get('image-preview-fullscreen')?.classList.contains('hidden')) {
      images.forEach(img => {
        const src = safeImage(img.getAttribute('src'));
        if (src) list.push({kind:'img', source:src, label:img.alt || 'GIF'});
      });
    }
    const sticker = typeof pendingStickers !== 'undefined' && safeImage(pendingStickers[input.id]);
    if (sticker) list.push({kind:'img',source:sticker,label:tr('Sticker')});

    const player = get('video-preview-player');
    if (player && !get('video-preview-fullscreen')?.classList.contains('hidden')) {
      const source = player.getAttribute('src');
      const local = /^(?:blob:|data:video\/)/i.test(source || '') ? source : '';
      const file = typeof notePostVideoFile !== 'undefined' && notePostVideoFile;
      if (local || file) list.push({kind:'video', source:local || file, poster:safeImage(player.getAttribute('poster')), label:tr('Video')});
    }
    const audio = typeof notePostVoiceFile !== 'undefined' && notePostVoiceFile;
    if (audio) list.push({kind:'audio',source:audio,label:tr('Audio')});
    return list;
  }

  function paintMedia(next) {
    if (next.length === currentMedia.length && next.every((x, i) => {
      const old = currentMedia[i];
      return x.kind === old.kind && x.source === old.source && x.label === old.label && x.poster === old.poster;
    })) return;
    cleanMedia();
    currentMedia = next;
    next.forEach(item => {
      const el = document.createElement(item.kind);
      const src = typeof item.source === 'string' ? item.source : URL.createObjectURL(item.source);
      if (typeof item.source !== 'string') localUrls.push(src);
      el.src = src;
      if (item.kind === 'img') {
        el.alt = item.label;
      } else {
        el.controls = true;
        el.preload = 'metadata';
        el.setAttribute('aria-label', item.label);
        if (item.kind === 'video') {
          el.playsInline = true;
          if (item.poster) el.poster = item.poster;
        }
      }
      media.append(el);
    });
  }

  function render() {
    if (!dialog.open) return;
    const lang = typeof getAppLanguage === 'function' ? getAppLanguage() : 'es';
    label('drex-post-preview-title', lang === 'es' ? 'Así se verá' : tr('Vista previa'));
    label('drex-preview-kicker', tr('Borrador'));
    close.textContent = editText[lang] || editText.es;

    const text = input.value.trim();
    label('drex-preview-text', text);
    label('drex-preview-author', get('note-author-name-fullscreen')?.textContent.trim());
    const avatarSrc = safeImage(get('note-author-image-fullscreen')?.getAttribute('src'));
    const avatar = get('drex-preview-avatar');
    if (avatarSrc && avatar.getAttribute('src') !== avatarSrc) avatar.src = avatarSrc;
    else if (!avatarSrc) avatar.removeAttribute('src');
    const audience = get('note-audience-selector')?.selectedOptions[0];
    const group = get('note-group-selector');
    const replies = get('note-reply-selector');
    const warnings = get('compose-warning-value')?.textContent.trim();
    const details = [
      group?.value ? group.selectedOptions[0]?.textContent.trim() : '',
      audience?.textContent.trim(),
      replies?.selectedOptions[0]?.textContent.trim(),
      warnings
    ].filter(Boolean);
    label('drex-preview-audience', details.join(' · '));
    const tag = get('note-flair-row')?.querySelector('.note-flair-chip[aria-pressed="true"]');
    label('drex-preview-tag', tag?.textContent.trim());

    const attachments = readMedia();
    paintMedia(attachments);
    const options = typeof getValidPollOptions === 'function' ? getValidPollOptions() || [] : [];
    const poll = get('drex-preview-poll');
    poll.hidden = !options.length;
    poll.replaceChildren(...options.map(option => {
      const item = document.createElement('li');
      item.textContent = option;
      return item;
    }));
    const quote = typeof drexPendingQuote !== 'undefined' && drexPendingQuote;
    label('drex-preview-quote', quote ? [quote.authorName,quote.content].filter(Boolean).join('\n') : '');
    label('drex-preview-empty', text || attachments.length || options.length || quote ? '' : tr('¿Qué quieres compartir?'));
  }

  function schedule() {
    if (dialog.open && !frame) frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }
  const observedIds = ['note-author-name-fullscreen','note-author-image-fullscreen','note-flair-row','preview-grid-fullscreen','image-preview-fullscreen','video-preview-fullscreen','note-voice-bar','note-poll-editor','note-quote-preview'];
  composer.addEventListener('input', schedule);
  composer.addEventListener('change', schedule);
  trigger.hidden = false;
  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    dialog.showModal();
    render();
    observer = new MutationObserver(schedule);
    observedIds.forEach(id => {
      const node = get(id);
      if (node) observer.observe(node, {subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['src','poster','class','aria-pressed']});
    });
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    observer?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    cleanMedia();
    if (trigger.getClientRects().length) trigger.focus({preventScroll:true});
  });
})();


/* Drex chat: silent unsend, shared by index.html and 404.html. */
(function installDrexSilentUnsend(){
  'use strict';
  const deletedByRoom=new Map();
  const isDeleted=m=>!!(m&&(m.deletedForAll||m.type==='deleted'));
  const tr=s=>typeof appT==='function'?appT(s):s;
  const room=()=>typeof currentChatRoomId!=='undefined'?currentChatRoomId:null;
  const keySet=cid=>{if(!deletedByRoom.has(cid))deletedByRoom.set(cid,new Set());return deletedByRoom.get(cid);};
  function forget(cid,id){
    if(!cid||!id)return;
    keySet(cid).add(id);
    try{
      const cached=chatMessagesMemoryCache.get(cid)||[];
      const next=cached.filter(m=>m.id!==id);
      if(next.length!==cached.length){
        chatMessagesMemoryCache.set(cid,next);
        _persistChatMessages(cid,next);
      }
    }catch(_){}
    if(room()!==cid)return;
    const list=document.getElementById('chat-room-messages');
    if(!list)return;
    const node=list.querySelector('[data-msg-id="'+CSS.escape(id)+'"]');
    if(node)node.remove();
    list.querySelectorAll('[data-reply-jump="'+CSS.escape(id)+'"]').forEach(n=>n.remove());
    list.querySelectorAll('.chat-date-separator').forEach(sep=>{
      let n=sep.nextElementSibling;
      while(n&&!n.dataset.msgId&&!n.classList.contains('chat-date-separator'))n=n.nextElementSibling;
      if(!n||n.classList.contains('chat-date-separator'))sep.remove();
    });
    try{if(chatReplyContext?.msgId===id)clearChatReply();}catch(_){}
    try{if(_lastChatMsgNode&&!_lastChatMsgNode.isConnected){_lastChatMsgNode=null;_lastChatMsgMeta=null;} _lastChatDateShown=Array.from(list.querySelectorAll('.chat-date-separator')).pop()?.dataset.chatDay||null;updateChatJumpButton();}catch(_){}
  }
  // Remove legacy tombstones before paint, including incoming updates and history.
  const style=document.createElement('style');
  style.textContent='#chat-room-messages .deleted-placeholder,#chat-room-messages > [data-msg-id]:has(.deleted-placeholder){display:none!important}';
  document.head.appendChild(style);
  const list=document.getElementById('chat-room-messages');
  function sweep(){
    const cid=room();if(!cid||!list)return;
    list.querySelectorAll('.deleted-placeholder').forEach(p=>{
      const id=p.dataset.delId||p.closest('[data-msg-id]')?.dataset.msgId;
      if(id)forget(cid,id);
      else (p.closest('[data-msg-id]')||p).remove();
    });
  }
  if(list){new MutationObserver(sweep).observe(list,{childList:true,subtree:true});sweep();}
  // The legacy renderer remains compatible with synced tombstone records.
  window._tombstoneChatMsgNode=id=>forget(room(),id);
  const oldQuote=window.drexReplyQuoteHtml;
  if(typeof oldQuote==='function')window.drexReplyQuoteHtml=function(rt,...args){
    if(rt&&(rt.deleted||deletedByRoom.get(room())?.has(rt.msgId)))return '';
    return oldQuote.call(this,rt,...args);
  };
  const oldPlaceholder=window.drexInboxIsPlaceholderMsg;
  const legacyPreview=s=>['Mensaje eliminado','Eliminaste este mensaje','Deleted message','Message deleted','You deleted this message','已删除的消息','你删除了这条消息','Mensagem excluída','Você excluiu esta mensagem','消息已删除'].includes(String(s||'').trim());
  if(typeof oldPlaceholder==='function')window.drexInboxIsPlaceholderMsg=function(value){
    return legacyPreview(value)||oldPlaceholder.call(this,value);
  };
  async function syncPreview(db,cid,id,uid,group,members){
    const snap=await db.ref('conversationMessages/'+cid).once('value');
    let newest=null,newestId=null,previous=null;
    snap.forEach(ch=>{
      const m=ch.val();newest=m;newestId=ch.key;
      if(m&&!isDeleted(m)&&(!m.autoDestroyAt||Number(m.autoDestroyAt)>Date.now()))previous=m;
    });
    // Do not overwrite the preview for a newer active message.
    if(newestId!==id&&newest&&!isDeleted(newest))return;
    const m=previous||{};
    const raw=m.text||(m.images?.length||m.image?tr('Foto'):m.gifUrl?'GIF':m.sticker?tr('Sticker'):m.files?.length?tr(m.files.some(f=>f&&f.voice)?'Audio':'Archivo'):'');
    const ids=new Set([uid,...members]);
    const meta=(await db.ref((group?'groupChats/':'conversations/')+cid).once('value')).val()||{};
    Object.keys(meta[group?'members':'participants']||{}).forEach(x=>ids.add(x));
    const up={};
    if(!group){up['conversations/'+cid+'/lastMessage']=raw;up['conversations/'+cid+'/lastSenderId']=m.senderId||'';}
    ids.forEach(x=>{
      if(!x)return;
      const p='userConversations/'+x+'/'+cid;
      up[p+'/lastMessage']=group&&raw?(m.senderId===x?tr('Tú'):m.senderName||tr('Usuario'))+': '+raw:raw;
      up[p+'/lastSenderId']=m.senderId||'';
    });
    await db.ref().update(up);
    try{localStorage.removeItem(CHAT_CONVERSATIONS_CACHE_KEY);}catch(_){}
  }
  window.deleteChatMessageForAll=async function(){
    const id=activeReactionMsgId||window._lastReactionMsgId;
    const cid=room(),user=DrexCloud.auth().currentUser,group=!!currentChatIsGroup;
    const members=group?(Array.isArray(currentGroupMembers)?currentGroupMembers.slice():Object.keys(currentGroupMembers||{})):[currentChatRecipient];
    hideChatReactionPicker();
    if(!id||!cid||!user)return;
    const db=DrexCloud.database(),ref=db.ref('conversationMessages/'+cid+'/'+id);
    try{
      const m=(await ref.once('value')).val();
      if(!m||m.senderId!==user.uid||isDeleted(m))return;
      // Retain a content-free sync marker so offline clients also remove the message.
      await ref.update({deletedForAll:true,type:'deleted',text:'',image:null,images:null,gifUrl:null,sticker:null,files:null,replyTo:null});
      forget(cid,id);
      try{_releaseChatFileRefsOfMsg(m,id);}catch(_){}
      const results=await Promise.allSettled([
        db.ref('msgReactions/'+cid+'/'+id).remove(),
        db.ref('conversationPinned/'+cid).once('value').then(s=>{if(s.val()?.msgId===id)return db.ref('conversationPinned/'+cid).remove();}),
        syncPreview(db,cid,id,user.uid,group,members)
      ]);
      if(results[2].status==='rejected')console.warn('Drex: chat preview refresh failed');
    }catch(_){showMiniToast(tr('No se pudo eliminar el mensaje. Inténtalo de nuevo.'));}
  };
  const btn=document.querySelector('#chat-reaction-delete-row button');
  if(btn){
    const label=()=>{const lang=typeof getAppLanguage==='function'?getAppLanguage():'es';return ({es:'Anular envío',en:'Unsend',zh:'撤回',pt:'Cancelar envio',fr:'Annuler l’envoi',ja:'送信を取り消す',ko:'보내기 취소'})[lang]||'Unsend';};
    const refresh=()=>{const name=label();const span=btn.querySelector('span');if(span&&span.textContent!==name)span.textContent=name;if(btn.getAttribute('aria-label')!==name)btn.setAttribute('aria-label',name);};
    refresh();
    new MutationObserver(refresh).observe(btn,{childList:true,subtree:true,characterData:true});
  }
})();

/* Drex conversation library — private bookmarks, shared content and extra reactions. */
(function installDrexConversationLibrary(){
  'use strict';
  const menu=document.querySelector('#chat-header-menu .space-y-2');
  const picker=document.getElementById('chat-reaction-picker');
  const roomView=document.getElementById('chat-room-view');
  if(!menu||!picker||!roomView||document.getElementById('drex-conversation-library'))return;
  const KEY='drex_chat_saved_messages_v1';
  const t=(es,en)=>{try{return getAppLanguage()==='es'?es:en;}catch(_){return es;}};
  const context=()=>{try{return {cid:currentChatRoomId,uid:DrexCloud.auth().currentUser?.uid};}catch(_){return {};}};
  const same=c=>{const now=context();return !!c.cid&&!!c.uid&&c.cid===now.cid&&c.uid===now.uid;};
  const eligible=m=>!!(m&&!m.deletedForAll&&m.type!=='deleted'&&!m.viewOnce&&!m.autoDestroyAt);
  const make=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt!=null)el.textContent=txt;return el;};
  const button=(txt,cls,fn)=>{const el=make('button',cls,txt);el.type='button';el.addEventListener('click',fn);return el;};
  function saved(c){
    try{const data=JSON.parse(localStorage.getItem(KEY)||'{}');const ids=data[c.uid]?.[c.cid];return Array.isArray(ids)?ids.filter(x=>typeof x==='string'&&/^[A-Za-z0-9_-]+$/.test(x)).slice(0,30):[];}catch(_){return [];}
  }
  function store(c,ids){
    try{const data=JSON.parse(localStorage.getItem(KEY)||'{}')||{};data[c.uid] ||= {};data[c.uid][c.cid]=ids;localStorage.setItem(KEY,JSON.stringify(data));return true;}catch(_){return false;}
  }
  const notify=s=>{try{showMiniToast(s);}catch(_){}};
  const style=make('style');
  style.textContent=`
    #drex-conversation-library{position:fixed;inset:0;z-index:82;background:var(--theme-bg,#fff);color:var(--theme-text,#202124);display:flex;flex-direction:column;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}
    #drex-conversation-library[hidden],#drex-extra-reactions[hidden]{display:none!important}
    .dcl-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--theme-border,#ddd)}
    .dcl-head h2{font-size:17px;font-weight:700;flex:1}.dcl-close{font-size:24px;width:44px;height:44px}
    .dcl-tabs{display:flex;gap:6px;padding:12px 16px;overflow:auto}.dcl-tab{white-space:nowrap;border-radius:12px;padding:10px 14px;font-size:13px;background:var(--theme-surface-muted,#eee);color:inherit}
    .dcl-tab[aria-selected=true]{background:var(--theme-text,#202124);color:var(--theme-bg,#fff)}
    .dcl-list{flex:1;overflow:auto;padding:0 16px 16px;overscroll-behavior:contain}
    .dcl-note{font-size:12px;color:var(--theme-muted,#777);padding:8px 16px 12px}
    .dcl-entry{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--theme-border,#ddd);padding:12px 0}
    .dcl-entry button:first-child{flex:1;min-width:0;text-align:left;overflow-wrap:anywhere;font-size:14px;padding:8px 0;color:inherit}
    .dcl-entry small{display:block;color:var(--theme-muted,#777);font-size:12px;margin-top:4px}
    .dcl-remove{padding:8px;font-size:12px;color:var(--theme-muted,#777);flex:none}
    .dcl-empty{color:var(--theme-muted,#777);text-align:center;padding:36px 16px;font-size:14px}
    #drex-extra-reactions{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;padding:8px;background:var(--theme-surface,#fff);border-radius:16px;width:min(280px,80vw)}
    #drex-extra-reactions button{font-size:23px;min-height:40px;border-radius:8px}
    #chat-reaction-picker .msg-menu-card{max-height:55dvh;overflow:auto}
  `;
  document.head.appendChild(style);
  const overlay=make('section');overlay.id='drex-conversation-library';overlay.hidden=true;overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');
  const header=make('div','dcl-head'),title=make('h2'),tabs=make('div','dcl-tabs'),note=make('p','dcl-note'),list=make('div','dcl-list');
  title.id='drex-library-title';overlay.setAttribute('aria-labelledby',title.id);tabs.setAttribute('role','tablist');list.setAttribute('aria-live','polite');
  const closeBtn=button('‹','dcl-close',close);header.append(closeBtn,title);overlay.append(header,tabs,note,list);document.body.appendChild(overlay);
  let session=null,mode='links',unsub=[],savedUnsub=[],recent={},bookmarks={},hidden={},hiddenReady=false,recentReady=false,failed=false;
  const cleanup=arr=>{arr.splice(0).forEach(fn=>{try{fn();}catch(_){}});};
  function close(){session=null;cleanup(unsub);cleanup(savedUnsub);overlay.hidden=true;list.replaceChildren();recent={};bookmarks={};hidden={};}
  function listen(ref,cb,arr=unsub){const fail=()=>{failed=true;paint();};ref.on('value',cb,fail);arr.push(()=>ref.off('value',cb));}
  const tabNames={links:['Enlaces','Links'],files:['Archivos','Files'],saved:['Guardados','Saved']};
  const tabButtons={};
  Object.keys(tabNames).forEach(key=>{const b=button('', 'dcl-tab',()=>{mode=key;paint();});b.setAttribute('role','tab');tabs.appendChild(b);tabButtons[key]=b;});
  function startSaved(){
    cleanup(savedUnsub);bookmarks={};if(!session)return;
    const c=session,db=DrexCloud.database();
    saved(c).forEach(id=>listen(db.ref('conversationMessages/'+c.cid+'/'+id),s=>{if(session!==c||!same(c))return;bookmarks[id]=s.val();paint();},savedUnsub));
  }
  function open(){
    close();const c=context();if(!c.cid||!c.uid)return;session=c;mode='links';hiddenReady=false;recentReady=false;failed=false;
    closeChatHeaderMenu();overlay.hidden=false;title.textContent=t('Biblioteca del chat','Chat library');closeBtn.setAttribute('aria-label',t('Cerrar','Close'));closeBtn.focus();
    const db=DrexCloud.database();paint();
    listen(db.ref('chatDeletedForMe/'+c.uid+'/'+c.cid),s=>{if(session!==c||!same(c))return;hidden=s.val()||{};hiddenReady=true;paint();});
    listen(db.ref('conversationMessages/'+c.cid).limitToLast(150),s=>{if(session!==c||!same(c))return;recent=s.val()||{};recentReady=true;paint();});
    startSaved();
  }
  function jump(id){if(!session||!same(session))return;close();try{drexJumpToChatMsg(id);}catch(_){}}
  function preview(m){
    if(m.text)return String(m.text).slice(0,220);
    if(m.files?.length)return m.files.some(f=>f?.voice)?t('Audio','Voice message'):t('Archivo','File');
    if(m.image||m.images?.length)return t('Foto','Photo');
    if(m.gifUrl)return 'GIF';
    return t('Mensaje','Message');
  }
  function date(m){const ts=Number(m.timestamp);return ts>0?new Date(ts).toLocaleDateString():'';}
  function entry(id,heading,detail,remove){
    const row=make('div','dcl-entry'),b=button(heading,'',()=>jump(id));if(detail)b.appendChild(make('small','',detail));row.appendChild(b);
    if(remove)row.appendChild(button(t('Quitar','Remove'),'dcl-remove',()=>{const c=session;if(!c||!same(c))return;if(!store(c,saved(c).filter(x=>x!==id))){notify(t('No se pudo guardar el cambio','Could not save change'));return;}startSaved();paint();}));
    list.appendChild(row);
  }
  function paint(){
    if(!session||!same(session)){close();return;}
    Object.entries(tabButtons).forEach(([key,b])=>{b.textContent=t(...tabNames[key]);b.setAttribute('aria-selected',String(mode===key));});
    note.textContent=mode==='saved'?t('Privados en este dispositivo. No se guarda una copia del contenido.','Private on this device. Message content is not copied.'):t('Contenido de los últimos 150 mensajes. Toca para ir al mensaje.','Content from the last 150 messages. Tap to jump to the message.');
    list.replaceChildren();
    if(!hiddenReady||(mode!=='saved'&&!recentReady)){list.appendChild(make('p','dcl-empty',failed?t('No se pudo cargar','Could not load'):t('Cargando…','Loading…')));return;}
    let count=0;
    const visible=(id,m)=>!hidden[id]&&eligible(m);
    if(mode==='saved'){
      const ids=saved(session);
      ids.forEach(id=>{const m=bookmarks[id];if(visible(id,m)){entry(id,preview(m),date(m),true);count++;}});
      if(!count&&ids.some(id=>!Object.prototype.hasOwnProperty.call(bookmarks,id))&&!failed){list.appendChild(make('p','dcl-empty',t('Cargando…','Loading…')));return;}
    }else{
      Object.entries(recent).reverse().forEach(([id,m])=>{
        if(!visible(id,m))return;
        if(mode==='links'){
          const urls=[...new Set(String(m.text||'').match(/https?:\/\/[^\s<>"']+/gi)||[])];
          urls.slice(0,8).forEach(raw=>{try{const u=new URL(raw.replace(/[.,;!?]+$/,''));if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return;entry(id,u.hostname+u.pathname.slice(0,140),date(m),false);count++;}catch(_){}});
        }else if(Array.isArray(m.files)){
          m.files.forEach(file=>{if(!file||file.voice)return;entry(id,String(file.name||t('Archivo','File')).slice(0,180),date(m),false);count++;});
        }
      });
    }
    if(!count)list.appendChild(make('p','dcl-empty',failed?t('No se pudo cargar todo el contenido','Some content could not be loaded'):t('No hay contenido disponible','No content available')));
  }
  const menuButton=button(t('Biblioteca del chat','Chat library'),'chat-menu-action w-full py-3.5 px-4 rounded-2xl bg-[var(--theme-surface-muted)] text-left font-semibold text-[var(--theme-text)]',open);
  menu.insertBefore(menuButton,menu.lastElementChild);
  const actionList=picker.querySelector('.msg-menu-card .py-1');
  if(actionList){
    const bookmarkButton=button(t('Guardar para mí','Save for me'),'msg-menu-row',async()=>{
      const c=context(),id=activeReactionMsgId||window._lastReactionMsgId;hideChatReactionPicker();
      if(!c.cid||!c.uid||!id)return;
      const ids=saved(c),exists=ids.includes(id);
      if(!exists&&ids.length>=30){notify(t('Límite de 30 guardados por chat','Limit of 30 saved messages per chat'));return;}
      try{
        if(!exists){const db=DrexCloud.database(),[m,h]=await Promise.all([db.ref('conversationMessages/'+c.cid+'/'+id).once('value'),db.ref('chatDeletedForMe/'+c.uid+'/'+c.cid+'/'+id).once('value')]);if(!same(c)||h.val()||!eligible(m.val()))return notify(t('Este mensaje no se puede guardar','This message cannot be saved'));}
        if(!same(c))return;const latest=saved(c);const next=exists?latest.filter(x=>x!==id):[id,...latest.filter(x=>x!==id)].slice(0,30);
        if(!store(c,next))return notify(t('No se pudo guardar','Could not save'));
        notify(exists?t('Quitado de guardados','Removed from saved'):t('Guardado solo para ti','Saved just for you'));
      }catch(_){notify(t('No se pudo guardar','Could not save'));}
    });
    actionList.insertBefore(bookmarkButton,document.getElementById('chat-edit-btn-row'));
    const pill=picker.querySelector('.msg-menu-pill');
    if(pill){
      const extra=make('div');extra.id='drex-extra-reactions';extra.hidden=true;
      ['😍','🥰','😭','😢','😡','😱','👏','🙌','🙏','🎉','💯','✨','💙','💚','💛','💔','🤔','😴'].forEach(em=>extra.appendChild(button(em,'',e=>{e.stopPropagation();extra.hidden=true;submitChatReaction(em);})));
      const more=button('+','tap44 w-9 h-9 rounded-full text-xl',e=>{e.stopPropagation();extra.hidden=!extra.hidden;more.setAttribute('aria-expanded',String(!extra.hidden));});
      more.setAttribute('aria-label',t('Más reacciones','More reactions'));more.setAttribute('aria-expanded','false');pill.appendChild(more);pill.after(extra);
      new MutationObserver(()=>{if(picker.classList.contains('hidden')){extra.hidden=true;more.setAttribute('aria-expanded','false');}else{const c=context(),id=activeReactionMsgId||window._lastReactionMsgId;bookmarkButton.textContent=saved(c).includes(id)?t('Quitar de guardados','Remove from saved'):t('Guardar para mí','Save for me');}}).observe(picker,{attributes:true,attributeFilter:['class']});
    }
  }
  new MutationObserver(()=>{if(roomView.classList.contains('hidden'))close();}).observe(roomView,{attributes:true,attributeFilter:['class']});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!overlay.hidden){e.preventDefault();close();}});
})();
