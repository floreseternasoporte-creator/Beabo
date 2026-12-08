(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const dialog = get('drex-post-preview');
  const trigger = get('drex-post-preview-trigger');
  const close = get('drex-post-preview-close');
  if (!trigger || !close || !dialog || typeof dialog.showModal !== 'function') return;
  const tr = key => typeof appT === 'function' ? appT(key) : key;
  const localUrls = [];

  function cleanMedia() {
    get('drex-preview-attachments').replaceChildren();
    localUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
  }

  function safeImage(src) {
    return /^(?:https?:\/\/|blob:|data:image\/)/i.test(src || '') ? src : '';
  }

  function label(id, value) {
    const el = get(id);
    el.textContent = value || '';
    el.hidden = !value;
  }

  function render() {
    cleanMedia();
    const lang = typeof getAppLanguage === 'function' ? getAppLanguage() : 'es';
    get('drex-post-preview-title').textContent = lang === 'es' ? 'Así se verá' : tr('Vista previa');
    const text = (get('note-content-fullscreen').value || '').trim();
    label('drex-preview-text', text);
    label('drex-preview-author', get('note-author-name-fullscreen').textContent.trim());
    const avatarSrc = safeImage(get('note-author-image-fullscreen').getAttribute('src'));
    const avatar = get('drex-preview-avatar');
    if (avatarSrc) avatar.src = avatarSrc;
    else avatar.removeAttribute('src');
    const audience = get('note-audience-selector').selectedOptions[0];
    label('drex-preview-audience', audience?.textContent.trim());
    const tag = get('note-flair-row').querySelector('.note-flair-chip[aria-pressed="true"]');
    label('drex-preview-tag', tag?.textContent.trim());

    const media = get('drex-preview-attachments');
    function photo(src, alt) {
      const url = safeImage(src);
      if (!url) return;
      const img = document.createElement('img');
      img.src = url;
      img.alt = alt;
      media.append(img);
    }
    const files = typeof notePostImageFiles === 'undefined' ? [] : notePostImageFiles;
    const alt = get('note-image-alt').value.trim();
    if (files.length) {
      files.forEach((file, index) => {
        const url = URL.createObjectURL(file);
        localUrls.push(url);
        photo(url, files.length === 1 && alt ? alt : tr('Foto') + ' ' + (index + 1));
      });
    } else {
      get('preview-grid-fullscreen').querySelectorAll('img').forEach(img => {
        photo(img.getAttribute('src'), img.alt || tr('Foto'));
      });
    }

    const attached = [];
    const video = get('video-preview-fullscreen');
    if (video && !video.classList.contains('hidden')) {
      const poster = get('video-preview-player').getAttribute('poster');
      if (poster) photo(poster, tr('Video'));
      attached.push(tr('Video'));
    }
    if (typeof notePostVoiceFile !== 'undefined' && notePostVoiceFile) attached.push(tr('Audio'));
    if (typeof getValidPollOptions === 'function' && getValidPollOptions()) attached.push(tr('Votación'));
    label('drex-preview-media-label', attached.join(' · '));
    label('drex-preview-empty', text || media.childElementCount || attached.length ? '' : tr('¿Qué quieres compartir?'));
  }

  trigger.hidden = false;
  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    render();
    dialog.showModal();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    cleanMedia();
    if (trigger.getClientRects().length) trigger.focus({preventScroll:true});
  });
})();
