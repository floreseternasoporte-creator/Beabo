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
