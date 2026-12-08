'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html');
assert.equal(html, read('404.html'));
function between(a,b) { const i=html.indexOf(a),j=html.indexOf(b,i+1); assert(i>=0&&j>i); return html.slice(i,j); }
const funcs=between('function collectFlatReplies(', 'function igCommentRowHTML(')
  +between('function renderCommentModern(', 'async function submitComment(');
const parent={id:'comments-list-view',appendChild(node){this.value=node.innerHTML;}};
const preview={...parent,id:'permalink-replies-list'};
const state=vm.createContext({
  currentPostId:'first', currentPinnedCommentPath:'',_expandedCommentReplies:new Set(),
  document:{createElement:()=>({style:{}}),getElementById:()=>null},
  appT:s=>s,isAccountBlockedForCurrentUser:id=>id==='blocked',isCommentHiddenForViewer:r=>!!r.hidden,
  commentHasHiddenWord:s=>s==='muted',sortCommentEntries:x=>x,escapeInlineSingleQuote:x=>x,escapeHTML:x=>x,
  igCommentRowHTML:o=>o.c.content,igRowOpts:(_n,_p,c)=>({c}),
  hydrateQuickFollowButtons(){},hydrateIgVoteButtons(){},
});
vm.runInContext(funcs,state);
const sample={content:'Comentario',replies:{ one:{content:'visible'}, two:{hidden:true,content:'oculta'}, three:{authorId:'blocked',content:'bloqueada'}, four:{content:'muted'} }};
function render(note='first',list=parent,c=sample){state.renderCommentModern(note,'p',c,list,0);return list.value;}
assert.match(render(),/aria-expanded="false" aria-controls="replies-p"/);
assert.match(render(),/Ver respuestas \(1\)/);
assert.doesNotMatch(render(),/oculta|bloqueada|muted/);
const label={};let hidden=true;let aria;
const button={setAttribute:(k,v)=>{assert.equal(k,'aria-expanded');aria=v},querySelector:()=>label};
const box={dataset:{noteId:'first',count:'1'},classList:{contains:()=>hidden,toggle:(_,v)=>hidden=v},closest:()=>parent,previousElementSibling:button};
button.nextElementSibling=box;
state.toggleIgReplies('p',button);
assert.equal(aria,'true'); assert.equal(label.textContent,'Ocultar respuestas');
assert.match(render(),/aria-expanded="true"/);
assert.doesNotMatch(render(),/class="hidden drex-comment-thread/);
assert.match(render('first',preview),/aria-expanded="false"/);
assert.match(render('second'),/aria-expanded="false"/);
state.document.getElementById=id=>id==='replies-p'?box:null;
state.toggleIgReplies('p');
assert.equal(aria,'false');assert.match(render(),/class="hidden drex-comment-thread/);
assert.doesNotMatch(render('first',parent,{content:'sin',replies:{x:{hidden:true}}}),/toggleIgReplies/);
assert.match(html,/if\(noteId!==currentPostId\)_expandedCommentReplies.clear\(\)/);
assert.match(html,/currentPostId=null;_commentNoticeTarget=null;_expandedCommentReplies.clear\(\)/);
console.log('OK: el hilo se mantiene abierto, es accesible y no revela respuestas ocultas.');
