// Mensajería móvil (bandeja y sala).
// Pruebas conductuales: se extraen las funciones REALES de index.html y se
// ejecutan en un vm con stubs mínimos; el resto son guardias de fuente.
// Uso: node tests/test-mensajeria-estilo-x.js [ruta/index.html]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'index.html'), 'utf8');
let failures = 0;
function check(name, cond) { console.log((cond ? '  OK  ' : '  FAIL ') + name); if (!cond) failures++; }

// Extrae `function name(...) {...}` probando cierres hasta que compile.
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) return null;
  let i = src.indexOf('{', src.indexOf(')', start));
  for (let end = src.indexOf('}', i); end !== -1; end = src.indexOf('}', end + 1)) {
    const code = src.slice(start, end + 1);
    try { new vm.Script(code); return code; } catch (_) { /* seguir */ }
  }
  return null;
}

// ---------- A. conductual: filas de la bandeja ----------
const names = ['openNewChatView', 'drexChatLocale', 'drexInboxIsPlaceholderMsg', 'drexInboxDisplayName', 'drexInboxUnreadCount', 'drexInboxRowHtml', 'renderAntesalaRequestsSection',
  'renderChatConversations', 'isLegacyChatConversationUnread', 'isChatConversationUnread'];
const code = names.map(n => extractFn(html, n)).filter(Boolean).join('\n');
check('se extraen las funciones reales (' + names.length + ')', names.every(n => code.includes('function ' + n + '(')));

const els = { 'chat-conversations-list': { innerHTML: '' }, 'chat-inbox-requests': { innerHTML: '' } };
const store = {};
const ctx = {
  document: { getElementById: id => els[id] || null },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem() {}, removeItem() {} },
  appT: s => s, escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  escapeInlineSingleQuote: s => String(s).replace(/'/g, "\\'"), getSafeMediaUrl: (u, d) => u || d,
  getVerificationIconByAuthor: () => '', fiestaStripEmoji: x => x, formatConvTime: () => '10:30',
  getAppLanguage: () => 'es', drexRequestsViewRefresh() {}, _CHAT_DEFAULT_AVATAR: 'data:x', renderChatInboxFilters() {},
  drexAntesalaCoreSplitInbox: items => ({ requests: items.filter(i => i.isRequest), chats: items.filter(i => !i.isRequest) }),
  filterChatInboxConversations: items => items, drexPresenceOnline: () => Promise.resolve(false),
  getChatLastReadKey: (u, id) => 'lr_' + u + '_' + id, chatUnreadAggActive: false, chatUnreadAggCache: {},
  DrexCloud: { auth: () => ({ currentUser: { uid: 'me' } }) },
  window: {}, chatInboxSubscription: null,
};
vm.createContext(ctx);
vm.runInContext(code, ctx);
const render = items => { els['chat-conversations-list'].innerHTML = ''; ctx.renderChatConversations(items); return els['chat-conversations-list'].innerHTML; };

const dm = { id: 'c1', isGroup: false, otherUid: 'u2', otherName: 'ana_l', otherDisplayName: 'Ana', otherHandle: 'ana_l', otherImage: 'a.png', updatedAt: 1, pinnedAt: 5, lastMessage: 'hola <b>', lastMessageSenderId: 'me' };
let out = render([dm]);
check('bandeja: título, búsqueda y filtros viven en la cabecera', /class="chat-inbox-header[^>]*>[\s\S]*?class="chat-inbox-title"[^>]*>Chats<\/h2>[\s\S]*?id="chat-inbox-filters"/.test(html));
check('DM: nombre arriba, vista previa y hora juntos debajo', out.indexOf('Ana') < out.indexOf('Tú: hola') && out.indexOf('Tú: hola') < out.indexOf('10:30'));
check('DM: @usuario no compite visualmente con el nombre en la bandeja', !out.includes('@ana_l'));
check('DM: vista previa con prefijo "Tú:" cuando el último mensaje es mío', out.includes('Tú: hola &lt;b&gt;'));
check('DM: la vista previa sigue escapada (XSS)', !out.includes('hola <b>'));
check('DM fijado: icono con nombre accesible', out.includes('role="img" aria-label="Fijado"'));
check('DM: avatar con punto de presencia con borde del tema', out.includes('presence-dot-u2') && out.includes('border-color:var(--theme-surface)'));
store['lr_me_c1'] = '100';
check('legado: mi propio último mensaje NO cuenta como no leído', !ctx.isChatConversationUnread({ ...dm, updatedAt: 200 }));
check('legado: mensaje ajeno más reciente SÍ es no leído', ctx.isChatConversationUnread({ ...dm, updatedAt: 200, lastMessageSenderId: 'u2' }));
delete store['lr_me_c1'];
check('legado: "marcar como no leída" (sin lastRead) sigue funcionando', ctx.isChatConversationUnread({ ...dm, updatedAt: 200 }));

ctx.chatUnreadAggActive = true; ctx.chatUnreadAggCache = { c1: { c: 2, r: 0 } };
out = render([{ ...dm, pinnedAt: 0, lastMessageSenderId: 'u2' }]);
check('no leído: insignia con el número de mensajes sin leer', out.includes('aria-label="No leídos 2">2</span>'));
check('no leído: fila marcada para distinguir nombre y vista previa', out.includes('class="chat-inbox-row" data-unread') && /\[data-unread\] \.chat-inbox-row-name\s*\{[^}]*font-weight: 800/.test(html));
ctx.chatUnreadAggCache = { c1: { c: 150, r: 0 } };
check('no leído: más de 99 se muestra como 99+', render([{ ...dm, pinnedAt: 0, lastMessageSenderId: 'u2' }]).includes('>99+</span>'));
ctx.chatUnreadAggCache = { c1: { c: 0, u: 5, r: 1 } };
check('no leído sin contador (grupos grandes): queda el punto', /<span class="w-2\.5 h-2\.5 rounded-full bg-\[var\(--drex-brand\)\] shrink-0" role="img"/.test(render([{ ...dm, pinnedAt: 0, lastMessageSenderId: 'u2' }])));
ctx.chatUnreadAggCache = { c1: { c: 2, r: 0 } };
check('sin "Tú:" cuando el último mensaje es del otro', !out.includes('Tú: '));
ctx.chatUnreadAggCache = {};

out = render([{ ...dm, pinnedAt: 0, lastMessage: 'Nueva conversación' }]);
check('placeholder "Nueva conversación" en cursiva y sin prefijo', out.includes('italic') && !out.includes('Tú: '));
out = render([{ ...dm, pinnedAt: 0, lastMessage: 'Sin mensajes aún' }]);
check('placeholder "Sin mensajes aún" también en cursiva', out.includes('italic'));

const grp = { id: 'g1', isGroup: true, groupId: 'g1', groupName: 'Equipo', groupImage: '', updatedAt: 1, pinnedAt: 0, lastMessage: 'Ana: hola' };
out = render([grp]);
check('grupo: onclick abre la sala del grupo y conserva menú contextual', out.includes("openGroupChatRoom('g1')") && out.includes('showConvOptions(\'group\',\'g1\''));
check('grupo: avatar de respaldo usa una superficie que respeta el tema', out.includes('style="background:var(--theme-surface-muted)"') && html.includes('div.style.background="var(--theme-surface-muted)"') && !html.includes('linear-gradient(135deg,#e7ecf3 0%,#b6c0d1 100%)'));
out = render([{ ...dm, pinnedAt: 0, isRequest: true }]);
check('solicitudes: se muestran en un acceso separado de los chats', !out.includes('openChatRoomFromInbox') && els['chat-inbox-requests'].innerHTML.includes('openChatRequestsView()'));
check('bandeja vacía: mensaje claro para iniciar una conversación', out.includes('chat-inbox-empty') && out.includes('Sin conversaciones aún'));
check('bandeja vacía: ofrece Nuevo mensaje y no manda a buscar el botón de arriba',
  /<button type="button" class="chat-inbox-empty-action" onclick="openNewChatView\(\)">[\s\S]*?<span>Nuevo mensaje<\/span>/.test(out)
  && !out.includes('botón de arriba'));
let opened = false, focused = false, hideNav = false, search = null;
els['chat-inbox-view'] = { classList: { add(value) { check('acción oculta bandeja', value === 'hidden'); } } };
els['new-chat-view'] = { classList: { remove(value) { opened = value === 'hidden'; } } };
els['new-chat-search-input'] = { value: 'anterior', focus() { focused = true; } };
Object.assign(ctx, {
  drexInboxTypingStop() {}, syncSearchClearButton() {},
  setBottomNavVisibility(value) { hideNav = value === false; },
  searchUsersForNewChat(value) { search = value; },
});
vm.runInContext(out.match(/class="chat-inbox-empty-action" onclick="([^"]+)"/)[1], ctx);
check('Nuevo mensaje abre el selector, limpia y enfoca la búsqueda', opened && focused && hideNav && search === '' && els['new-chat-search-input'].value === '');
const originalFilter = ctx.filterChatInboxConversations;
ctx.filterChatInboxConversations = () => [];
out = render([dm]);
check('sin coincidencias no se confunde con una bandeja nueva', out.includes('Sin resultados') && !out.includes('chat-inbox-empty-action'));
ctx.filterChatInboxConversations = originalFilter;
out = render([{ ...dm, archivedAt: 1 }]);
check('archivadas: mantiene su acceso separado y no muestra el botón de bienvenida', out.includes('Archivadas') && !out.includes('chat-inbox-empty-action'));
ctx.chatInboxSubscription = { hasData: false };
check('cargando: no muestra la bandeja vacía antes de recibir datos', render([]) === '');
ctx.chatInboxSubscription = null;
const last = render([dm, { ...dm, id: 'c2', otherUid: 'u3' }]);
check('cada chat ofrece un botón propio de opciones', (last.match(/aria-label="Opciones"/g) || []).length === 2);

// ---------- B. guardias de fuente: datos y sala ----------
check('datos: userConversations guarda lastSenderId (emisor y receptor)',
  html.includes('"/lastSenderId"]=senderUid;updates["userConversations/"+recipientId') && html.includes('+"/lastSenderId"]=senderUid;aggMemberUids=[senderUid,recipientId]'));
check('datos: la bandeja lee lastSenderId y lo expone como lastMessageSenderId',
  html.includes('lastMessageSenderId:lastSender') && html.includes('let lastSender=meta.lastSenderId||""'));
check('filtros: zona táctil de 44 px y estado accesible', /\.chat-filter-chip\s*\{[^}]*min-height: 44px/.test(html) && html.includes('btn.setAttribute("aria-pressed",String(btn.dataset.chatFilter===chatInboxFilter))'));
check('sala: la hora de los mensajes usa el idioma de la app', html.includes('const _loc=drexChatLocale();'));
check('sala: burbujas con cola estilo X y se retira al agrupar', html.includes('bubble.dataset.tail="1"') && html.includes('_prevTail.style.borderBottomRightRadius=""'));
check('sala: recibo con tilde "Visto · hora" / "Enviado" y colores del tema', html.includes('chat-seen-badge flex items-center gap-1 text-[11px]') && html.includes('appT("Visto")+" · "') && html.includes('appT("Enviado")') && html.includes('if(mine&&_readReceiptListener)_renderReadReceipt(_drexLastReadAt)'));
check('sala: pastilla de sistema y mensaje eliminado sin colores fijos',
  !html.includes('bg-white border border-[#e5e9ee]') && !html.includes('border border-[#dce1e5] text-[#b6c0d1] text-xs italic'));
check('sala: texto de "eliminado" en vivo pasa por appT', html.includes('${isMine?appT("Eliminaste este mensaje"):appT("Mensaje eliminado")}'));
check('estados de error/vacío de la bandeja con variables del tema',
  !html.includes('bg-white border border-[#dce1e5] rounded-2xl p-5 text-center text-[#6b7280]">No pudimos cargar') );

// ---------- C. v2: cabecera, presentación, compositor ----------
check('cabecera: @usuario bajo el nombre (elemento + carga + oculto en grupos)', html.includes('id="chat-room-handle"') && html.includes('_h1.textContent="@"+data.username') && html.includes('getElementById("chat-room-handle")?.classList.add("hidden")'));
check('datos: el perfil de chat expone username y displayName por separado', html.includes('username:data.username||"",displayName:data.displayName||""') && html.includes('otherHandle:other?.username||lastProfile?.otherHandle'));
check('sala: tarjeta de presentación (avatar, nombre, @usuario) solo en DMs y se retira si hay mensajes anteriores',
  html.includes('try{drexChatIntroCreate(container)}catch(_){}') && html.includes('if(currentChatIsGroup||!currentChatRecipient)return;const d=document.createElement("div");d.id="chat-room-intro"') && html.includes('document.getElementById("chat-room-intro")?.remove()'));
check('compositor: foto y GIF dentro del campo redondeado, enviar aparece al escribir (ids y handlers intactos)',
  html.includes('id="chat-photo-btn"') && html.includes('id="chat-gif-btn" onclick="openGifPanel()"') && html.includes('id="chat-send-btn" onclick="sendChatMessage()" class="hidden') && html.includes('id="chat-voice-btn" onclick="drexVoiceStartRecording()"') && html.includes('id="chat-room-input"'));
const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
check('sw.js: versión de caché >= drex-v135', (/const DREX_SW_VERSION = 'drex-v(\d+)'/.exec(sw) || [0, 0])[1] >= 135);
const fallback = fs.readFileSync(path.join(__dirname, '..', '404.html'), 'utf8');
const chatSections = source => {
  const uiStart = source.indexOf('<div id="chat-inbox-view"');
  const uiEnd = source.indexOf('<div id="chat-reaction-picker"', uiStart);
  const logicStart = source.indexOf('function drexInboxIsPlaceholderMsg(');
  const logicEnd = source.indexOf('const _presenceCache={}', logicStart);
  if (uiStart < 0 || uiEnd <= uiStart || logicStart < 0 || logicEnd <= logicStart) return null;
  return [source.slice(uiStart, uiEnd), source.slice(logicStart, logicEnd)];
};
const indexChat = chatSections(html);
const fallbackChat = chatSections(fallback);
check('404.html mantiene sincronizadas las vistas y funciones de mensajería', !!indexChat && !!fallbackChat && indexChat[0] === fallbackChat[0] && indexChat[1] === fallbackChat[1]);
console.log('\nRESULTADO: ' + (failures ? failures + ' FALLO(S)' : 'OK'));
process.exit(failures ? 1 : 0);
