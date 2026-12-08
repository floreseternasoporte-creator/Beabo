'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = read('index.html');
assert.equal(html, read('404.html'));
const hubStart = html.indexOf('<div id="creator-hub-view"');
const hub = html.slice(hubStart, html.indexOf('<div id="pulso-view"', hubStart));
assert.doesNotMatch(hub, /\byt-/);
assert.match(hub, /creatorHubSelectFormat\('post'\)/);
assert.match(hub, /openEnVivoSection\(\)/);
const start = html.indexOf('<div id="note-creation-fullscreen"');
const editor = html.slice(start, html.indexOf('<div id="gif-picker-overlay"', start));
assert.equal((editor.match(/onclick="publishNoteFromFullscreen\(\)"/g)||[]).length, 1);
for (const id of ['note-content-fullscreen','tool-media','tool-camera','tool-gif','tool-voice','tool-hd','note-hdr-drafts-btn','note-hdr-schedule-btn','note-audience-selector','note-reply-selector','note-group-selector','video-preview-player']) {
  assert.ok(editor.includes('id="' + id + '"'), id);
}
assert.match(editor, /id="drex-compose-notice"[^>]*role="status"/);
assert.match(read('drex-create.css'), /--theme-surface/);
const fn = html.match(/function publishNoteFromFullscreen\(\)\{[\s\S]+?(?=let currentFeedTab)/)[0];
let saved = 0, warmed = 0, requests = 0, notices = [];
const input = {value:'Borrador con foto'};
const files = [{}];
const never = {then() { return this; }, catch() { return this; }};
const context = vm.createContext({
  navigator: {onLine:false}, notePostPublishing:false, window:{},
  notePostImageFiles:files, selectedNotePostGif:null, notePostVideoFile:null, notePostVoiceFile:null,
  drexPendingQuote:null, _drexLastPostAt:0, document:{getElementById:()=>({})},
  DrexCloud:{auth:()=>({currentUser:{uid:'test'}}),database:()=>({ref:()=>({once:()=>{requests++;return never;}})})},
  appT: s=>s, getValidPollOptions:()=>null, getSpinnerMarkup:()=>'', setNotePublishBusy:()=>{},
  renderNotePostPhotoPreviews:()=>{}, resolveCommentContent:()=>input.value, warmNoteAudioContext:()=>{warmed++;},
  drexSetComposerNotice: (m='')=>notices.push(m), saveCurrentNoteDraft:()=>{saved++;},
});
vm.runInContext(fn,context);
context.publishNoteFromFullscreen();
assert.equal(saved,1);
assert.match(notices.at(-1),/Sin conexión/);
assert.equal(warmed,0);
assert.equal(requests,0);
assert.equal(files.length,1);
assert.equal(input.value,'Borrador con foto');
context.navigator.onLine=true;
context.publishNoteFromFullscreen();
context.publishNoteFromFullscreen();
assert.equal(context.notePostPublishing,true);
assert.equal(requests,1,'no se abre una segunda solicitud mientras se publica');
console.log('OK: editor de Drex, adjuntos, intento sin conexión y bloqueo de envíos simultáneos.');
