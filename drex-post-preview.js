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
    label('drex-preview-audience', audience?.textContent.trim());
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
