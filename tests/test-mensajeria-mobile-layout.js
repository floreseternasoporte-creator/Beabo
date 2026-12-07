'use strict';

// Pruebas móviles de mensajería sin modificar el HTML de la app.
// Uso: node tests/test-mensajeria-mobile-layout.js [raíz-del-checkout]
// Si Chromium está instalado, también mide el DOM/CSS real a 390 px.
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');

// Node 20 keeps WebSocket behind an experimental flag; CI uses Node 20.
if (typeof globalThis.WebSocket === 'undefined' && /^v20\./.test(process.version) && process.env.DREX_MOBILE_TEST_WS !== '1') {
  const rerun = spawnSync(process.execPath, ['--experimental-websocket', __filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, DREX_MOBILE_TEST_WS: '1' }
  });
  if (rerun.error) {
    console.error('No se pudo activar WebSocket para el test en Node 20: ' + rerun.error.message);
    process.exit(1);
  }
  process.exit(rerun.status === null ? 1 : rerun.status);
}

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const fallback = fs.readFileSync(path.join(root, '404.html'), 'utf8');
let passed = 0;
let failed = 0;
let checksQueue = Promise.resolve();
function check(name, fn) {
  checksQueue = checksQueue.then(async () => {
    try { await fn(); passed++; console.log('  OK  ' + name); }
    catch (e) { failed++; console.log('  FAIL ' + name + ': ' + e.message); }
  });
}

check('index.html y 404.html mantienen sincronizadas las vistas y funciones de mensajería', () => {
  const chatSections = source => {
    const uiStart = source.indexOf('<div id="chat-inbox-view"');
    const uiEnd = source.indexOf('<div id="chat-reaction-picker"', uiStart);
    const logicStart = source.indexOf('function drexInboxIsPlaceholderMsg(');
    const logicEnd = source.indexOf('const _presenceCache={}', logicStart);
    assert(uiStart >= 0 && uiEnd > uiStart, 'no se encontró la región de vistas de chat');
    assert(logicStart >= 0 && logicEnd > logicStart, 'no se encontró la región de lógica del inbox');
    return [source.slice(uiStart, uiEnd), source.slice(logicStart, logicEnd)];
  };
  assert.deepStrictEqual(chatSections(fallback), chatSections(html));
});
check('viewport móvil permite safe areas y resize del teclado', () => {
  const meta = html.match(/<meta\s+name="viewport"[^>]*>/i)?.[0] || '';
  assert(meta.includes('width=device-width'));
  assert(meta.includes('viewport-fit=cover'));
  assert(meta.includes('interactive-widget=resizes-content'));
});
check('390 px: bandeja y sala usan ancho fluido, no un ancho fijo de escritorio', () => {
  const inbox = html.match(/<div id="chat-inbox-view"[^>]*>/)?.[0] || '';
  const room = html.match(/<div id="chat-room-view"[^>]*>/)?.[0] || '';
  assert(inbox.includes('fixed inset-0'));
  assert(room.includes('fixed inset-0') && room.includes('flex flex-col'));
  assert(html.includes('max-w-2xl mx-auto w-full h-full flex flex-col relative'));
  assert(!/width\s*:\s*\d{3,}px/i.test(inbox + room));
});
check('390 px: la lista de mensajes conserva scroll vertical propio', () => {
  const messages = html.match(/<div id="chat-room-messages"[^>]*>/)?.[0] || '';
  assert(messages.includes('flex-1 overflow-y-auto'));
  assert(messages.includes('overscroll-behavior:contain'));
  assert(messages.includes('touch-action:pan-y'));
  assert(messages.includes('-webkit-overflow-scrolling:touch'));
});
check('compositor conserva el margen inferior de safe-area y controles accesibles', () => {
  const toolbar = html.match(/<div id="chat-main-toolbar"[^>]*>/)?.[0] || '';
  assert(toolbar.includes('padding-bottom:max(0.75rem,env(safe-area-inset-bottom))'));
  assert(html.includes('id="chat-room-input"'));
  assert(html.includes('id="chat-send-btn"'));
  assert(html.includes('aria-label="Escribe un mensaje"'));
});

const marker = '(function(){var vv=window.visualViewport;';
const start = html.indexOf(marker);
const close = start >= 0 ? html.indexOf('})();', start) : -1;
check('helper visualViewport sigue presente y escuchando resize/scroll', () => {
  assert(start >= 0 && close > start, 'no se encontró el helper visualViewport');
  const block = html.slice(start, close + 4);
  assert(block.includes('vv.addEventListener("resize",scheduleApply)'));
  assert(block.includes('vv.addEventListener("scroll",scheduleApply)'));
  assert(block.includes('window._resetChatViewport=resetChatViewport'));
  assert(block.includes('window._applyChatViewport=scheduleApply'));
});
check('teclado simulado: aplica offsetTop/altura, agrupa eventos y limpia el RAF previo', () => {
  assert(start >= 0 && close > start, 'no se encontró el helper visualViewport');
  const block = html.slice(start, close + 4);
  const listeners = {};
  const frames = new Map();
  let nextFrame = 0;
  const viewport = {
    height: 844,
    offsetTop: 0,
    addEventListener(type, callback) { (listeners[type] ||= []).push(callback); },
    fire(type) { for (const callback of listeners[type] || []) callback(); }
  };
  const room = {
    style: {},
    classList: { hidden: true, contains(name) { return name === 'hidden' && this.hidden; } }
  };
  const window = { visualViewport: viewport };
  const context = {
    window,
    document: { getElementById(id) { return id === 'chat-room-view' ? room : null; } },
    requestAnimationFrame(callback) { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); }
  };
  function flushFrames() {
    const current = [...frames.values()];
    frames.clear();
    current.forEach(callback => callback());
  }
  vm.runInNewContext(block, context);
  window._applyChatViewport();
  flushFrames();
  assert.strictEqual(room.style.height, undefined, 'la vista oculta no debe moverse');
  room.classList.hidden = false;
  window._applyChatViewport();
  flushFrames();
  assert.strictEqual(room.style.height, '844px');
  viewport.height = 430;
  viewport.offsetTop = 24;
  viewport.fire('resize');
  viewport.fire('scroll');
  assert.strictEqual(frames.size, 1, 'resize + scroll deben agruparse en un RAF');
  flushFrames();
  assert.strictEqual(room.style.top, '24px');
  assert.strictEqual(room.style.bottom, 'auto');
  assert.strictEqual(room.style.height, '430px');
  window._resetChatViewport();
  assert.strictEqual(room.style.top, '');
  assert.strictEqual(room.style.bottom, '');
  assert.strictEqual(room.style.height, '');
});
check('abrir y cerrar la conversación aplican y resetean el viewport dinámico', () => {
  const openAt = html.indexOf('function openChatRoomFromInbox(');
  const closeAt = html.indexOf('function closeChatRoomView(){');
  assert(openAt >= 0 && closeAt >= 0);
  const openEnd = html.indexOf('function ', openAt + 30);
  const closeEnd = html.indexOf('function ', closeAt + 30);
  assert(html.slice(openAt, openEnd).includes('window._applyChatViewport()'));
  assert(html.slice(closeAt, closeEnd).includes('window._resetChatViewport()'));
});

check('buscar usuarios descarta respuestas anteriores y conserva la consulta más reciente', async () => {
  const start = html.indexOf('let chatNewSearchSequence=0;');
  const end = html.indexOf('function openChatFromUserSelection(', start);
  const results = { innerHTML: '' };
  const pending = {};
  let runSearch;
  const context = {
    document: { getElementById: () => results },
    appT: value => value,
    escapeHtml: value => value,
    clearTimeout: () => {},
    setTimeout: callback => { runSearch = callback; },
    searchUserDirectoryByPrefix: query => new Promise(resolve => { pending[query] = resolve; }),
  };
  vm.runInNewContext('let chatSearchDebounceTimer;\n' + html.slice(start, end), context);
  context.searchUsersForNewChat('a');
  const first = runSearch();
  context.searchUsersForNewChat('ana');
  const second = runSearch();
  pending.ana([]);
  await second;
  assert(results.innerHTML.includes('No encontramos usuarios.'));
  pending.a([{ uid: 'old-result' }]);
  await first;
  assert(results.innerHTML.includes('No encontramos usuarios.'));
});

check('marcar todo espera confirmación y conserva las solicitudes', async () => {
  const start = html.indexOf('async function _markAllChatsRead(');
  const end = html.indexOf('function loadChatInboxHeader(', start);
  let finishWrite;
  let renders = 0;
  const writes = [];
  const context = {
    DrexCloud: {
      auth: () => ({ currentUser: { uid: 'me' } }),
      database: () => ({
        ref: path => ({
          once: async () => ({ val: () => ({ normal: { req: 0 }, request: { req: 1 } }) }),
          transactionBlind: () => {
            writes.push(path);
            return new Promise(resolve => { finishWrite = resolve; });
          },
        }),
      }),
    },
    drexAntesalaCoreIsRequestMeta: meta => meta.req === 1,
    localStorage: { setItem() {} },
    getChatLastReadKey: () => '',
    chatUnreadAggActive: true,
    chatUnreadAggCache: {},
    allChatConversations: [],
    updateChatUnreadBadge() {},
    renderChatConversations: () => { renders++; },
  };
  vm.runInNewContext(html.slice(start, end), context);
  const marking = context._markAllChatsRead();
  await new Promise(setImmediate);
  assert.deepStrictEqual(writes, ['chatUnread/me/normal']);
  assert.strictEqual(renders, 0);
  finishWrite();
  await marking;
  assert.strictEqual(context.chatUnreadAggCache.normal.c, 0);
  assert.strictEqual(context.chatUnreadAggCache.request, undefined);
  assert.strictEqual(renders, 1);
});

check('bandeja: una sola suscripción, actualizaciones sin spinner y aislamiento por cuenta', async () => {
  const start = html.indexOf('function stopChatInboxSubscription(');
  const end = html.indexOf('async function getChatUserProfile(', start);
  const status = { innerHTML: '' };
  const list = { innerHTML: '' };
  const active = new Map();
  const renders = [];
  const pendingProfiles = new Map();
  let account = 'a';
  let subscriptions = 0;
  let spinners = 0;
  const context = {
    chatInboxSubscription: null, allChatConversations: [],
    chatUnreadAggActive: false, chatUnreadBadgeUid: '',
    CHAT_CONVERSATIONS_CACHE_KEY: 'inbox', CHAT_CACHE_TTL_MS: 25000, _CHAT_DEFAULT_AVATAR: '',
    document: { getElementById: id => id === 'chat-inbox-status' ? status : list },
    DrexCloud: {
      auth: () => ({ currentUser: { uid: account } }),
      database: () => ({ ref: path => ({
        on(event, callback) {
          assert.strictEqual(event, 'value');
          subscriptions++;
          active.set(path, callback);
        },
        off(event, callback) {
          assert.strictEqual(event, 'value');
          assert.strictEqual(active.get(path), callback);
          active.delete(path);
        },
      }) }),
    },
    localStorage: {
      getItem: () => JSON.stringify({ uid: 'other', loadedAt: Date.now(), items: [{ id: 'private' }] }),
      setItem() {},
    },
    renderChatConversations: items => {
      list.innerHTML = items.map(item => item.lastMessage).join(',');
      renders.push(list.innerHTML);
    },
    getChatUserProfile: uid => uid === 'slow'
      ? new Promise(resolve => { pendingProfiles.set(uid, resolve); })
      : Promise.resolve({ name: uid }),
    drexAntesalaCoreIsRequestMeta: () => false,
    drexAntesalaRefreshRequestIds() {},
    drexInboxTypingStop() {},
    getSpinnerMarkup: () => { spinners++; return 'spinner'; },
    setTimeout: () => 1, clearTimeout() {},
    appT: text => text,
  };
  vm.runInNewContext(html.slice(start, end), context);

  context.loadChatConversations();
  context.loadChatConversations();
  assert.strictEqual(spinners, 1);
  assert.strictEqual(subscriptions, 1);
  assert.strictEqual(list.innerHTML, '');
  const publish = active.get('userConversations/a');
  const snapshot = (message, otherUid = 'friend') => ({
    val: () => ({ conversation: { lastMessage: message, updatedAt: 1, otherUid } }),
  });
  await publish(snapshot('Primer mensaje'));
  assert.strictEqual(status.innerHTML, '');
  assert.strictEqual(list.innerHTML, 'Primer mensaje');
  await publish(snapshot('Primer mensaje'));
  assert.deepStrictEqual(renders, ['Primer mensaje']);
  const old = publish(snapshot('Antiguo', 'slow'));
  assert.strictEqual(list.innerHTML, 'Primer mensaje');
  await publish(snapshot('Mensaje nuevo'));
  assert.strictEqual(list.innerHTML, 'Mensaje nuevo');
  pendingProfiles.get('slow')({ name: 'slow' });
  await old;
  assert.strictEqual(list.innerHTML, 'Mensaje nuevo');
  context.loadChatConversations();
  assert.strictEqual(subscriptions, 1);
  assert.strictEqual(spinners, 1);

  account = 'b';
  context.loadChatConversations();
  assert(!active.has('userConversations/a'));
  assert.strictEqual(list.innerHTML, '');
  await publish(snapshot('Ignorar cuenta anterior'));
  await active.get('userConversations/b')({ val: () => null });
  context.loadChatConversations();
  assert.strictEqual(subscriptions, 2);
  assert.strictEqual(spinners, 2);
  assert.strictEqual(status.innerHTML, '');
  assert.strictEqual(list.innerHTML, '');
});

check('Chromium a 390 px: sin overflow, teclado simulado, compositor y scroll visibles', async () => {
  const candidates = [process.env.CHROMIUM_BIN, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
  const chromium = candidates.find(file => fs.existsSync(file));
  if (!chromium) {
    console.log('       SKIP de render real: Chromium no está instalado; siguen activos los checks estáticos/VM.');
    return;
  }
  assert(start >= 0 && close > start, 'no se encontró el helper visualViewport');
  const headEnd = html.toLowerCase().indexOf('</head>');
  assert(headEnd > 0, 'no se encontró </head>');
  const head = html.slice(0, headEnd);
  const styles = [...head.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n');
  const inboxStart = html.indexOf('<div id="chat-inbox-view"');
  const inboxEnd = html.indexOf('\n<div id="chat-requests-view"', inboxStart);
  const roomStart = html.indexOf('<div id="chat-room-view"');
  const roomEnd = html.indexOf('\n<div id="chat-reaction-picker"', roomStart);
  assert(inboxStart >= 0 && inboxEnd > inboxStart && roomStart >= 0 && roomEnd > roomStart, 'no se encontró markup del inbox/sala');
  const spriteStart = html.indexOf('<svg id="chat-icon-definitions"');
  assert(spriteStart >= 0, 'no se encontró el conjunto de iconos de mensajería');
  const spriteEnd = html.indexOf('</svg>', spriteStart) + '</svg>'.length;
  const iconDefinitions = html.slice(spriteStart, spriteEnd);
  const productionHelper = html.slice(start, close + 4);
  const roomInteractions = html.slice(html.indexOf('function chatAtLatestMessage('), html.indexOf('function subscribeChatMessages('));
  const harness = `
(async function(){
  const checks=[];
  const check=(ok,name,details)=>checks.push({ok:!!ok,name,details:details||''});
  const listeners={};
  const vv={height:844,offsetTop:0,addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},fire(type){(listeners[type]||[]).forEach(fn=>fn());}};
  Object.defineProperty(window,'visualViewport',{configurable:true,value:vv});
  ${productionHelper}
  ${roomInteractions}
  window.jumpToLatestChatMessage=jumpToLatestChatMessage;
  window.updateChatJumpButton=updateChatJumpButton;
  const inbox=document.getElementById('chat-inbox-view');
  const room=document.getElementById('chat-room-view');
  const messages=document.getElementById('chat-room-messages');
  const toolbar=document.getElementById('chat-main-toolbar');
  const input=document.getElementById('chat-room-input');
  inbox.classList.remove('hidden');
  const profile=document.getElementById('chat-inbox-profile-avatar');
  profile.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="120"><rect width="60" height="120" fill="blue"/></svg>');
  await profile.decode();
  const avatarRect=profile.getBoundingClientRect();
  check(avatarRect.width===44 && avatarRect.height===44 && getComputedStyle(profile).objectFit==='cover','foto vertical recortada en círculo de 44 px',JSON.stringify({width:avatarRect.width,height:avatarRect.height}));
  const paintsIcon=(selector)=>{
    const icon=document.querySelector(selector+' svg use');
    return !!icon && !!document.querySelector(icon.getAttribute('href')) && icon.getBBox().width>0;
  };
  check(paintsIcon('.chat-compose-button'),'la burbuja de redactar usa un símbolo dibujado');
  const inboxRect=inbox.getBoundingClientRect();
  check(document.querySelector('[data-chat-filter]').getBoundingClientRect().height>=44,'filtros accesibles al tacto');
  check(inboxRect.width===390 && document.documentElement.scrollWidth<=390,'390px inbox sin desbordamiento',JSON.stringify({width:inboxRect.width,doc:document.documentElement.scrollWidth}));
  room.classList.remove('hidden');
  window._applyChatViewport();
  await new Promise(requestAnimationFrame);
  check(room.getBoundingClientRect().height===844,'390x844 sala completa',String(room.getBoundingClientRect().height));
  vv.height=430;vv.offsetTop=24;vv.fire('resize');vv.fire('scroll');
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const roomRect=room.getBoundingClientRect(),toolRect=toolbar.getBoundingClientRect(),inputRect=input.getBoundingClientRect();
  const safePadding=parseFloat(getComputedStyle(toolbar).paddingBottom)||0;
  for (const id of ['chat-photo-btn','chat-voice-btn','chat-plus-btn']) {
    const rect=document.getElementById(id).getBoundingClientRect();
    check(rect.width>=44 && rect.height>=44, id+' tiene objetivo táctil de 44 px');
    check(paintsIcon('#'+id), id+' muestra su icono');
  }
  check(roomRect.height===430 && roomRect.top===24,'teclado: viewport reducido y offset aplicados',JSON.stringify({top:roomRect.top,height:roomRect.height}));
  check(toolRect.bottom<=roomRect.bottom+0.5 && inputRect.bottom<=toolRect.bottom+0.5,'teclado: compositor e input siguen dentro de la sala',JSON.stringify({room:roomRect.bottom,toolbar:toolRect.bottom,input:inputRect.bottom}));
  check(safePadding>=10.5,'safe area: el compositor mantiene padding inferior',String(safePadding));
  for(let i=0;i<24;i++){const row=document.createElement('div');row.style.height='42px';row.textContent='Mensaje '+i;messages.appendChild(row);}
  check(messages.scrollHeight>messages.clientHeight && getComputedStyle(messages).overflowY==='auto','historial largo: scroll interno');
  check(document.documentElement.scrollWidth<=390,'390px sala sin overflow horizontal',String(document.documentElement.scrollWidth));
  messages.scrollTop=0;
  const jump=document.getElementById('chat-scroll-bottom-btn');
  updateChatJumpButton();
  check(!jump.classList.contains('hidden'),'volver al final aparece al revisar el historial');
  jump.click();
  await new Promise(requestAnimationFrame);
  check(chatAtLatestMessage(messages),'volver al final muestra el último mensaje');

  const bubble=document.createElement('div');
  messages.lastElementChild.append(bubble);
  let replies=0;
  bindChatMessageTouch(bubble,false,()=>{},()=>{replies++});
  const touch=(type,x,y)=>{
    const event=new Event(type,{bubbles:true,cancelable:true});
    const point={identifier:1,clientX:x,clientY:y};
    Object.defineProperties(event,{touches:{value:type==='touchend'?[]:[point]},changedTouches:{value:[point]}});
    bubble.dispatchEvent(event);
  };
  touch('touchstart',30,50); touch('touchmove',55,52); touch('touchmove',88,52);
  check(bubble.style.transform==='translateX(58px)' && bubble.previousElementSibling?.hasAttribute('data-ready'),'deslizar acompaña al dedo y señala cuándo responder');
  touch('touchend',88,52);
  check(replies===1 && !bubble.style.transform,'deslizar abre una respuesta y restablece la burbuja');
  touch('touchstart',30,50); touch('touchmove',58,55); touch('touchcancel',58,55);
  check(replies===1 && !bubble.style.transform,'cancelar el gesto limpia la burbuja');
  touch('touchstart',30,50); touch('touchmove',36,100); touch('touchend',100,130);
  check(replies===1,'el scroll vertical no activa una respuesta');
  window._resetChatViewport();
  check(room.style.height==='' && room.style.top==='' && room.style.bottom==='','al cerrar se limpian los estilos del viewport');
  document.body.setAttribute('data-mobile-test',checks.every(c=>c.ok)?'PASS':'FAIL');
  document.body.setAttribute('data-mobile-checks',JSON.stringify(checks));
})().catch(e=>{document.body.setAttribute('data-mobile-test','ERROR');document.body.setAttribute('data-mobile-checks',String(e.stack||e));});`;
  const fixture = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"><style>' + styles + '</style></head><body>' + iconDefinitions + html.slice(inboxStart, inboxEnd) + html.slice(roomStart, roomEnd) + '<script>' + harness + '</script></body></html>';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drex-mobile-layout-'));
  // Serve the fixture over localhost so Chromium policies can block file://.
  const fixtureServer = http.createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(fixture);
  });
  await new Promise(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
  const child = spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  let socket;
  try {
    const portFilePath = path.join(dir, 'DevToolsActivePort');
    const deadline = Date.now() + 10000;
    let portFile = '';
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('Chromium terminó antes de abrirse: ' + stderr.slice(-1000));
      try { portFile = fs.readFileSync(portFilePath, 'utf8'); if (portFile.trim()) break; } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert(portFile.trim(), 'Chromium no abrió su puerto de control: ' + stderr.slice(-1000));
    const port = Number(portFile.split(/\r?\n/)[0]);
    const version = await fetch('http://127.0.0.1:' + port + '/json/version').then(response => response.json());
    socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let nextId = 0;
    const pending = new Map();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (!message.id || !pending.has(message.id)) return;
      const callbacks = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) callbacks.reject(new Error(message.error.message));
      else callbacks.resolve(message.result || {});
    });
    const command = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const targets = await command('Target.getTargets');
    const page = targets.targetInfos.find(target => target.type === 'page');
    assert(page, 'Chromium no abrió una pestaña para el test');
    const attached = await command('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    const sessionId = attached.sessionId;
    await command('Page.enable', {}, sessionId);
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844 }, sessionId);
    const navigation = await command('Page.navigate', { url: 'http://127.0.0.1:' + fixtureServer.address().port }, sessionId);
    assert(!navigation.errorText, navigation.errorText);
    let result;
    const renderDeadline = Date.now() + 10000;
    while (Date.now() < renderDeadline) {
      const evaluated = await command('Runtime.evaluate', { expression: "({test:document.body&&document.body.getAttribute('data-mobile-test'),checks:document.body&&document.body.getAttribute('data-mobile-checks')})", returnByValue: true }, sessionId);
      result = evaluated.result && evaluated.result.value;
      if (result && result.test) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert(result && result.test === 'PASS', 'Chromium a 390 px: ' + (result && result.checks || stderr.slice(-1000) || 'no devolvió el resultado del test'));
  } finally {
    if (socket) socket.close();
    fixtureServer.close();
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolve => child.once('close', resolve)), new Promise(resolve => setTimeout(resolve, 1000))]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

checksQueue.then(() => {
  console.log('\n' + passed + ' pasadas, ' + failed + ' fallidas');
  process.exit(failed ? 1 : 0);
});
