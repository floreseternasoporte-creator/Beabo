/* DrexPostGifts — regalos en publicaciones + libro de envíos.
 *
 * HALLAZGOS EN EL CÓDIGO VIVO (HEAD 33243a0, v1.5.18; verificado 2026-12-09):
 *
 * (a) Barra de acciones del post: la construye buildDrexPostCardHTML(note, ctx)
 *     dentro del bloque diferido data-drex-defer="feed" de index.html. El usuario
 *     que mira es ctx.user; el autor es note.authorId; el id es note.id. La barra
 *     (.drex-post-actions) trae, en orden: comentario (pill), eco (pill),
 *     compartir (.drex-action-icon), guardar (.drex-action-icon) y, solo en el
 *     post propio, ${drexViewsOwnBadgeForNote(note,user)}. El botón de regalo se
 *     inserta entre guardar y el distintivo de vistas con
 *     ${typeof DrexPostGifts!=="undefined"?DrexPostGifts.buttonHTML(note,user):""}.
 *     Cada tarjeta vive en un <div class="drex-post w-full" data-note-id="...">
 *     (feed, perfil, comentarios, permalink y buscador), y la meta del autor está
 *     en [data-author-id] dentro de la tarjeta: por eso la hidratación tardía
 *     puede localizar la barra de un post por su data-note-id.
 *
 * (b) NO EXISTE saldo real de Monedas Drex en el cliente: en index.html y
 *     drex-cloud.js no hay "coins", "saldo" ni "wallet" de usuario. DrexCloud
 *     (drex-cloud.js) marca wallets/transactions/stripe_events/ratelimit como
 *     SERVER_ONLY_PKS: el navegador NO puede escribir en esas particiones (la
 *     escritura se rechaza con permission-denied). DECISIÓN: el libro vive en
 *     DrexCloud bajo rutas que el cliente sí puede escribir y NO debita dinero
 *     real ni saldo alguno: cada envío es un registro en Monedas Drex de prueba,
 *     etiquetado así en la UI. Cobros y retiros reales exigen una Lambda
 *     servidora (ver docs/post-gifts-monetization.md del prototipo 5fb9e00).
 *
 * (c) Persistencia: DrexCloud es DynamoDB (tabla drex-kv); pk = primer segmento
 *     de la ruta, sk = resto unido con "/". La API Ref ofrece once("value")
 *     (lecturas por prefijo con begins_with), set, update, push/pushAsync y
 *     transaction. El libro son TRES índices con el mismo recibo, clave
 *     requestId (= id del recibo):
 *       postGiftReceipts/<requestId>                    (canónico)
 *       postGiftReceiptsByAuthor/<authorId>/<requestId> (lo lee la pista 2)
 *       postGiftReceiptsByPost/<postId>/<requestId>     (contador del post)
 *     Cada registro lleva id=requestId, postId, giftId, giftName, priceCoins,
 *     creatorShareCoins, drexShareCoins (reparto 50/50 exacto), senderId,
 *     authorId (derivado del registro communityNotes/<postId>, nunca del
 *     cliente sin verificar), status:"confirmed", createdAt (ms) y
 *     settlement:"drex-coins-test". Idempotencia: reintentar con el mismo
 *     requestId relee primero el registro canónico y devuelve el recibo
 *     existente sin volver a escribir. El contador del post se DERIVA contando
 *     los registros del índice por post (nunca se incrementa un contador
 *     aparte, para no duplicar en reintentos).
 *
 * CONTRATO COMPARTIDO CON LA PISTA 2 (drex-monetization.js, ya en el árbol):
 * el contrato es A NIVEL DE DATOS, no de llamadas JS entre módulos.
 *   - Rutas del libro: LEDGER_PATHS de DrexMonetization =
 *     {receipts:"postGiftReceipts", byAuthor:"postGiftReceiptsByAuthor"}.
 *     Este módulo añade postGiftReceiptsByPost para el contador; los tres
 *     índices llevan el mismo recibo con la misma clave (requestId).
 *   - Forma del recibo: {id, requestId, postId, giftId, giftName, priceCoins,
 *     creatorShareCoins, drexShareCoins, senderId, authorId,
 *     status:"confirmed", createdAt}. Solo status "confirmed" suma en el
 *     estimado de la pista 2 (COUNTED_STATUS). Reparto: creatorShareCoins =
 *     floor(priceCoins/2); con precios pares es 50/50 exacto.
 *   - Activación: users/<uid>/monetization = {active, activatedAt,
 *     deactivatedAt, updatedAt} (lo escribe la pista 2 al activar).
 *     La elegibilidad (correo + identidad verificados) ya la comprobó la
 *     pista 2 en el momento de activar; este módulo solo re-verifica, para
 *     CADA AUTOR, lo que el visor sí puede leer: activación vigente, cuenta
 *     no bloqueada y verificación de identidad vigente (users/<uid>.verified
 *     o verifiedUsers/<uid>). El correo verificado del autor NO es legible
 *     desde el perfil (vive en la sesión Cognito del autor), así que no se
 *     re-comprueba por autor: la activación vigente es la prueba de que se
 *     verificó al activar.
 *   - Ganancias: la pista 2 las calcula PULL cada vez que abre su vista
 *     (loadState relee postGiftReceiptsByAuthor/<uid>); este módulo NO
 *     empuja nada tras el envío.
 *   - Las constantes de rutas y forma se duplican en ambos archivos a
 *     propósito (pistas en paralelo); tests/test-drex-post-gifts.js las
 *     compara contra drex-monetization.js cuando ese archivo está presente.
 *
 * ESTILO: no se añaden utilidades nuevas de Tailwind a index.html. El botón
 * reutiliza la clase existente .drex-action-icon; el resto de la hoja usa
 * clases propias .dpg-* inyectadas por este archivo, con las variables de
 * tema ya presentes (--theme-*, --drex-brand) y la paleta Drex plana
 * (índigo #2F33B8, tinta #1C2B4A, fondo #F0F4F9). Cero emojis como iconos:
 * el icono es un SVG de trazo; los glifos de texto (✧ ☾ ☄ ◇ ♕ ◉) solo son
 * el último recurso si el GIF y el PNG no cargan.
 */
(function (root) {
  "use strict";

  /* ---------------- Núcleo puro (también exportado para Node) ---------------- */

  var LEDGER_RECEIPTS = "postGiftReceipts";
  var LEDGER_BY_AUTHOR = "postGiftReceiptsByAuthor";
  var LEDGER_BY_POST = "postGiftReceiptsByPost";
  var COUNTED_STATUS = "confirmed";
  var POSTS_PATH = "communityNotes";
  var CURRENCY = "coins";
  // Estados de autor para el botón. "eligible" = verificado y sin bloqueo
  // pero sin activar (informativo: el botón solo aparece con "active").
  var AUTHOR_STATES = ["active", "eligible", "ineligible", "unavailable", "unknown"];

  var catalog = [
    ["chisporbita", "Chispórbita", 20, "✧"],
    ["lunacoral", "Lunacoral", 60, "☾"],
    ["cometaluz", "Cometaluz", 120, "☄"],
    ["prismaleta", "Prismaleta", 240, "◇"],
    ["coronova", "Coronova", 500, "♕"],
    ["orbitabismo", "Orbitabismo", 1000, "◉"]
  ].map(function (row) {
    return Object.freeze({
      id: row[0], name: row[1], coins: row[2], glyph: row[3],
      src: "assets/drex-gifts/" + row[0] + ".gif",
      png: "assets/drex-gifts/" + row[0] + ".png"
    });
  });
  Object.freeze(catalog);
  var byId = {};
  catalog.forEach(function (g) { byId[g.id] = g; });

  // Todos los precios del catálogo son pares: el reparto 50/50 es exacto.
  // Si un precio futuro fuera impar, el creador recibe el piso y Drex el resto
  // (misma regla que splitCoins de la pista 2).
  function split(price) {
    var p = Math.floor(Number(price) || 0);
    var creator = Math.floor(p / 2);
    return { creator: creator, platform: p - creator, total: p };
  }

  var idOk = function (id) {
    return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  };
  function isTruthy(v) { return v === true || v === "true" || v === 1 || v === "1"; }
  function isSafeNonNegInt(n) { return Number.isSafeInteger(n) && n >= 0; }

  function newRequestId() {
    var c = root.crypto || (typeof crypto !== "undefined" ? crypto : null);
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    if (c && typeof c.getRandomValues === "function") {
      return Array.from(c.getRandomValues(new Uint8Array(16)), function (v) {
        return v.toString(16).padStart(2, "0");
      }).join("");
    }
    return "req-" + Date.now().toString(36) + "-" +
      Math.floor(Math.random() * 0xffffffff).toString(36);
  }

  // Forma del recibo = contrato con la pista 2 (ver cabecera). id = requestId.
  function buildRecord(input) {
    var gift = byId[input.giftId];
    if (!gift) throw new Error("gift-unknown");
    if (!idOk(input.requestId) || !idOk(input.postId) ||
        !idOk(input.senderId) || !idOk(input.authorId)) {
      throw new Error("gift-bad-id");
    }
    var parts = split(gift.coins);
    var now = typeof input.now === "number" ? input.now : Date.now();
    return {
      id: input.requestId,
      requestId: input.requestId,
      postId: input.postId,
      giftId: gift.id,
      giftName: gift.name,
      priceCoins: gift.coins,
      creatorShareCoins: parts.creator,
      drexShareCoins: parts.platform,
      senderId: input.senderId,
      authorId: input.authorId,
      status: COUNTED_STATUS,
      createdAt: now,
      createdAtIso: new Date(now).toISOString(),
      currency: CURRENCY,
      settlement: "drex-coins-test"
    };
  }

  // Decisión pura de visibilidad del botón. authorState: "active" | otro.
  function isButtonVisible(viewerUid, post, authorState) {
    if (!idOk(viewerUid) || !post || !idOk(post.id)) return false;
    var authorId = post.authorId || post.userId || "";
    if (!idOk(authorId)) return false;
    if (viewerUid === authorId) return false;
    return authorState === "active";
  }

  // Espejo de isAccountBlockedData de la pista 2 (misma lectura del perfil).
  function isAccountBlockedData(data) {
    if (!data) return false;
    if (data.accountStatus === "deactivated" || data.accountStatus === "pending_deletion") return true;
    var mod = data.modDeactivation;
    if (mod && mod.at && Date.now() < (mod.until || 0)) return true;
    if (data.blocked && data.blockedUntil && Date.now() < data.blockedUntil) return true;
    return false;
  }

  // Espejo de normalizeActivation de la pista 2.
  function normalizeActivation(data) {
    if (!data || typeof data !== "object") {
      return { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" };
    }
    return {
      active: data.active === true,
      activatedAt: typeof data.activatedAt === "string" ? data.activatedAt : "",
      deactivatedAt: typeof data.deactivatedAt === "string" ? data.deactivatedAt : "",
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : ""
    };
  }

  // Estado de un AUTOR para el botón, desde lo que el visor puede leer.
  // parts: {profile, verifiedIndex, activation}. El correo verificado no se
  // re-comprueba por autor (no es legible): la activación vigente es la
  // prueba de que se verificó al activar (la pista 2 lo exigió entonces).
  function authorStateFromParts(parts) {
    parts = parts || {};
    var activation = normalizeActivation(parts.activation);
    if (isAccountBlockedData(parts.profile)) return "unavailable";
    var verified = isTruthy(parts.profile && parts.profile.verified) || !!parts.verifiedIndex;
    if (!verified) return "ineligible";
    if (!activation.active) return "eligible";
    return "active";
  }

  // Carga el estado de un autor. store.readAuthorParts(authorId) devuelve
  // {profile, verifiedIndex, activation} (tres lecturas DrexCloud).
  async function loadAuthorState(store, authorId) {
    if (!store || typeof store.readAuthorParts !== "function") {
      throw new Error("gift-no-store");
    }
    if (!idOk(authorId)) throw new Error("gift-bad-id");
    var parts = await store.readAuthorParts(authorId);
    return authorStateFromParts(parts || {});
  }

  // Estimado del creador (50%) desde recibos. Espejo de sumEarnings de la
  // pista 2: solo status "confirmed"; comparte el autor si se pasa; si falta
  // creatorShareCoins se deriva de priceCoins.
  function sumCreatorEarnings(records, expectedAuthorId) {
    var list = Array.isArray(records) ? records : Object.values(records || {});
    var total = 0;
    list.forEach(function (r) {
      if (!r || typeof r !== "object") return;
      if (r.status !== COUNTED_STATUS) return;
      if (expectedAuthorId && typeof r.authorId === "string" && r.authorId !== expectedAuthorId) return;
      var share = null;
      if (isSafeNonNegInt(r.creatorShareCoins)) share = r.creatorShareCoins;
      else if (isSafeNonNegInt(r.priceCoins)) share = split(r.priceCoins).creator;
      if (share === null) return;
      total += share;
    });
    return total;
  }

  /* sendGift(store, input): escribe el envío en el libro, idempotente.
   * store: {readPost, readReceipt, readAuthorParts, writeRecord, countForPost}
   * input: {postId, giftId, requestId, senderId, authorHint?}
   * El autor se deriva del registro del post; authorHint (lo que llevaba el
   * botón) solo se usa para detectar una discrepancia y abortar.
   * El recibo canónico es postGiftReceipts/<requestId>; los índices por
   * autor y por post son secundarios (si uno falla, indexPending=true pero
   * el envío sigue: el canónico existe y puede reconstruirlos).
   * Devuelve {receipt, deduped, confirmed, indexPending}. confirmed=false
   * si, tras escribir, la relectura no encontró el registro (p. ej.
   * escritura encolada sin red: el Outbox de DrexCloud la sincronizará;
   * el recibo es provisional).
   */
  async function sendGift(store, input) {
    if (!store || typeof store.readPost !== "function" ||
        typeof store.readReceipt !== "function" ||
        typeof store.writeRecord !== "function") {
      throw new Error("gift-no-store");
    }
    if (!idOk(input.postId) || !idOk(input.requestId) || !idOk(input.senderId)) {
      throw new Error("gift-bad-id");
    }
    if (!byId[input.giftId]) throw new Error("gift-unknown");
    var post = await store.readPost(input.postId);
    if (!post || typeof post !== "object") throw new Error("post-missing");
    var authorId = post.authorId || post.userId || "";
    if (!idOk(authorId)) throw new Error("post-no-author");
    if (input.authorHint && input.authorHint !== authorId) {
      throw new Error("author-mismatch");
    }
    var existing = await store.readReceipt(input.requestId);
    if (existing && typeof existing === "object" && existing.requestId === input.requestId) {
      return { receipt: existing, deduped: true, confirmed: true, indexPending: false };
    }
    var record = buildRecord({
      requestId: input.requestId, postId: input.postId,
      giftId: input.giftId, senderId: input.senderId, authorId: authorId,
      now: input.now
    });
    await store.writeRecord("receipts", input.requestId, record);
    var indexPending = false;
    try {
      await store.writeRecord("byAuthor", authorId + "/" + input.requestId, record);
    } catch (_) { indexPending = true; }
    try {
      await store.writeRecord("byPost", input.postId + "/" + input.requestId, record);
    } catch (_) { indexPending = true; }
    var confirmed = false;
    try {
      var check = await store.readReceipt(input.requestId);
      confirmed = !!(check && check.requestId === input.requestId);
    } catch (_) { confirmed = false; }
    return { receipt: record, deduped: false, confirmed: confirmed, indexPending: indexPending };
  }

  var pureExports = {
    catalog: catalog, split: split, idOk: idOk, newRequestId: newRequestId,
    buildRecord: buildRecord, isButtonVisible: isButtonVisible,
    authorStateFromParts: authorStateFromParts,
    loadAuthorState: loadAuthorState,
    sumCreatorEarnings: sumCreatorEarnings, sendGift: sendGift,
    LEDGER_RECEIPTS: LEDGER_RECEIPTS, LEDGER_BY_AUTHOR: LEDGER_BY_AUTHOR,
    LEDGER_BY_POST: LEDGER_BY_POST, COUNTED_STATUS: COUNTED_STATUS,
    POSTS_PATH: POSTS_PATH, CURRENCY: CURRENCY, AUTHOR_STATES: AUTHOR_STATES
  };

  // En Node, exportar solo el núcleo puro (sin tocar el DOM).
  if (typeof module === "object" && module.exports) {
    module.exports = pureExports;
    return;
  }

  /* ---------------- Navegador ---------------- */

  var doc = root.document;
  var tr = function (v) { return typeof root.appT === "function" ? root.appT(v) : v; };
  var escape = function (v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var num = new Intl.NumberFormat("es");
  var giftIcon = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7h4a2.5 2.5 0 1 0-2.4-3.2L12 7H8a2.5 2.5 0 1 1 2.4-3.2L12 7Zm0 0v14M4 12h16v9H4zm-1-5h18v5H3z"/></svg>';

  var AUTHOR_CACHE_TTL_MS = 120000;
  var authorCache = {};   // authorId -> {state, at}
  var authorInflight = {}; // authorId -> Promise<state>

  function currentUid() {
    try {
      var u = root.DrexCloud && root.DrexCloud.auth ? root.DrexCloud.auth().currentUser : null;
      return u && typeof u.uid === "string" ? u.uid : "";
    } catch (_) { return ""; }
  }

  function drexCloudStore() {
    var db = root.DrexCloud.database();
    function onceVal(path) {
      return db.ref(path).once("value").then(function (s) { return s.val(); });
    }
    return {
      readPost: function (postId) { return onceVal(POSTS_PATH + "/" + postId); },
      readReceipt: function (requestId) {
        return onceVal(LEDGER_RECEIPTS + "/" + requestId);
      },
      readAuthorParts: function (authorId) {
        return Promise.all([
          onceVal("users/" + authorId),
          onceVal("verifiedUsers/" + authorId),
          onceVal("users/" + authorId + "/monetization")
        ]).then(function (parts) {
          return { profile: parts[0], verifiedIndex: parts[1], activation: parts[2] };
        });
      },
      writeRecord: function (kind, key, record) {
        var base = kind === "byAuthor" ? LEDGER_BY_AUTHOR :
          kind === "byPost" ? LEDGER_BY_POST : LEDGER_RECEIPTS;
        return db.ref(base + "/" + key).set(record);
      },
      countForPost: function (postId) {
        return onceVal(LEDGER_BY_POST + "/" + postId).then(function (v) {
          return v && typeof v === "object" ? Object.keys(v).length : 0;
        });
      }
    };
  }

  // Estado en caché ("unknown" si no se ha cargado o caducó).
  function cachedAuthorState(authorId) {
    var hit = authorCache[authorId];
    if (hit && (Date.now() - hit.at) < AUTHOR_CACHE_TTL_MS) return hit.state;
    return "unknown";
  }

  // Carga (con caché + dedupe de vuelos) el estado de un autor. force=true
  // salta la caché: se usa para re-verificar justo antes de enviar.
  function getAuthorState(authorId, force) {
    if (!idOk(authorId)) return Promise.resolve("unknown");
    if (!force) {
      var cached = cachedAuthorState(authorId);
      if (cached !== "unknown") return Promise.resolve(cached);
    }
    if (authorInflight[authorId]) return authorInflight[authorId];
    var store;
    try { store = drexCloudStore(); } catch (_) { return Promise.resolve("unknown"); }
    var p = loadAuthorState(store, authorId).then(function (state) {
      authorCache[authorId] = { state: state, at: Date.now() };
      delete authorInflight[authorId];
      return state;
    }).catch(function () {
      delete authorInflight[authorId];
      return "unknown";
    });
    authorInflight[authorId] = p;
    return p;
  }

  function ensureAuthor(authorId) {
    getAuthorState(authorId, false).then(function (state) {
      if (state === "active") hydrateAuthor(authorId);
    }).catch(function () {});
  }

  // Botón para la barra de acciones. Síncrono: solo usa la caché de estados
  // de autor. Si el estado es "unknown", dispara la carga y devuelve "" por
  // ahora; hydrateAuthor lo insertará cuando llegue "active".
  function buttonHTML(note, user) {
    if (!note || !user) return "";
    var viewerUid = user.uid || "";
    var authorId = note.authorId || note.userId || "";
    if (!idOk(viewerUid) || !idOk(note.id) || !idOk(authorId)) return "";
    if (viewerUid === authorId) return "";
    var state = cachedAuthorState(authorId);
    if (state === "unknown") { ensureAuthor(authorId); return ""; }
    if (state !== "active") return "";
    return giftButtonHTML(note.id, authorId);
  }

  function giftButtonHTML(postId, authorId) {
    return '<button type="button" class="drex-action-icon drex-post-gift-trigger" data-dpg-post="' +
      escape(postId) + '" data-dpg-author="' + escape(authorId) +
      '" aria-haspopup="dialog" aria-label="' + escape(tr("Ver regalos para esta publicación")) +
      '">' + giftIcon + '<span data-dpg-count hidden></span></button>';
  }

  // Construye el mismo botón como elemento DOM (para hidratación).
  function buildGiftButton(postId, authorId) {
    var btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "drex-action-icon drex-post-gift-trigger";
    btn.setAttribute("data-dpg-post", postId);
    btn.setAttribute("data-dpg-author", authorId);
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-label", tr("Ver regalos para esta publicación"));
    btn.innerHTML = giftIcon + '<span data-dpg-count hidden></span>';
    return btn;
  }

  function cssEscape(value) {
    if (typeof root.CSS !== "undefined" && root.CSS && typeof root.CSS.escape === "function") {
      return root.CSS.escape(value);
    }
    return String(value).replace(/["\\]/g, "\\$&");
  }

  // Inserta el botón en las tarjetas ya renderizadas de un autor que acaba
  // de pasar a "active". La tarjeta es [data-note-id] y su autor [data-author-id].
  function hydrateAuthor(authorId) {
    if (!doc || typeof doc.querySelectorAll !== "function") return;
    if (!idOk(authorId) || cachedAuthorState(authorId) !== "active") return;
    var viewerUid = currentUid();
    if (!idOk(viewerUid) || viewerUid === authorId) return;
    var cards = doc.querySelectorAll("[data-note-id]");
    Array.prototype.forEach.call(cards, function (card) {
      try {
        var postId = card.getAttribute("data-note-id") || "";
        if (!idOk(postId)) return;
        var meta = card.querySelector('[data-author-id="' + cssEscape(authorId) + '"]');
        if (!meta) return;
        var bar = card.querySelector(".drex-post-actions");
        if (!bar || bar.querySelector(".drex-post-gift-trigger")) return;
        bar.appendChild(buildGiftButton(postId, authorId));
        refreshCounts();
      } catch (_) {}
    });
  }

  // Rellena el contador de regalos recibidos en cada botón visible.
  function refreshCounts() {
    if (!doc || typeof doc.querySelectorAll !== "function") return Promise.resolve();
    var store;
    try { store = drexCloudStore(); } catch (_) { return Promise.resolve(); }
    var btns = doc.querySelectorAll(".drex-post-gift-trigger:not([data-dpg-count-done])");
    var jobs = [];
    Array.prototype.forEach.call(btns, function (btn) {
      var postId = btn.getAttribute("data-dpg-post") || "";
      if (!idOk(postId)) { btn.setAttribute("data-dpg-count-done", "1"); return; }
      btn.setAttribute("data-dpg-count-done", "1");
      jobs.push(store.countForPost(postId).then(function (n) {
        var label = btn.querySelector("[data-dpg-count]");
        if (!label) return;
        if (n > 0) {
          label.hidden = false;
          label.textContent = num.format(n);
          btn.style.width = "auto";
          btn.style.padding = "0 10px";
          btn.style.gap = "4px";
        }
      }).catch(function () {}));
    });
    return Promise.all(jobs);
  }

  /* ---------------- Hoja inferior (bottom sheet) ---------------- */

  var css = [
    ".drex-post-gift-trigger{flex:none;color:var(--brand-indigo-text,var(--drex-brand,#3436b8))}",
    ".drex-post-gift-trigger .dpg-count{font-size:12px;font-variant-numeric:tabular-nums;color:var(--theme-muted,#5a6474)}",
    ".dpg-dialog{position:fixed;inset:auto 0 0;margin:0 auto;width:min(100%,34rem);height:55vh;height:clamp(21rem,55dvh,35rem);max-height:100dvh;max-width:100%;padding:0;border:1px solid var(--theme-border,#e1e5ed);border-radius:24px 24px 0 0;overflow:hidden;background:var(--theme-surface,#fff);color:var(--theme-text,#17223b);box-shadow:0 -18px 60px #0003;overscroll-behavior:contain}",
    ".dpg-dialog[open]{animation:dpg-rise .24s cubic-bezier(.2,.75,.2,1) both}.dpg-dialog::backdrop{background:#0c12266b;animation:dpg-veil .2s ease-out both}@keyframes dpg-rise{from{transform:translateY(28px);opacity:.48}to{transform:translateY(0);opacity:1}}@keyframes dpg-veil{from{opacity:0}to{opacity:1}}",
    ".dpg-root{height:100%;box-sizing:border-box;display:flex;flex-direction:column;min-height:0}.dpg-root [hidden]{display:none!important}",
    ".dpg-handle{display:block;margin:8px auto 1px;width:32px;height:4px;border-radius:8px;background:var(--theme-border,#d4d8e1);flex:none}",
    ".dpg-head{display:flex;align-items:center;justify-content:space-between;gap:9px;padding:3px 16px 10px;border-bottom:1px solid var(--theme-border,#e1e5ed);flex:none}.dpg-head h2{font-size:20px;line-height:1.18;font-weight:760;margin:0}.dpg-head p{font-size:12px;color:var(--theme-muted,#5a6474);margin:4px 0 0}",
    ".dpg-close{border:0;background:var(--theme-surface-subtle,#eef1f7);color:inherit;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;flex:none;font-size:23px;cursor:pointer}",
    ".dpg-main{padding:10px 16px 9px;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}.dpg-tag{display:inline-block;background:var(--theme-surface-subtle,#eef1f7);color:var(--brand-indigo-text,var(--theme-text,#202667));border:1px solid var(--theme-border,#e1e5ed);border-radius:7px;font-size:11px;font-weight:740;padding:3px 7px;margin:0 0 8px}",
    ".dpg-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.dpg-card{min-width:0;display:grid;grid-template-rows:clamp(29px,7.2vh,59px) auto auto;justify-items:center;align-items:center;gap:3px;padding:6px 3px;border:1px solid var(--theme-border,#e1e5ed);border-radius:13px;background:var(--theme-surface-subtle,#f4f5fb);color:inherit;text-align:center;cursor:pointer}",
    ".dpg-card[aria-pressed=true]{border-color:var(--drex-brand,#3d42c1);box-shadow:inset 0 0 0 1px var(--drex-brand,#3d42c1)}.dpg-art{height:100%;width:100%;display:grid;place-items:center;font-size:30px;color:var(--brand-indigo-text,#343dbb);position:relative}.dpg-art img{max-height:100%;max-width:100%;object-fit:contain;position:absolute}.dpg-art img:not([hidden]) + .dpg-glyph{visibility:hidden}.dpg-name{font-size:12px;line-height:1.13;font-weight:730;overflow-wrap:anywhere}.dpg-amount{font-size:11px;font-variant-numeric:tabular-nums;color:var(--theme-muted,#5a6474)}",
    ".dpg-foot{padding:8px 16px max(8px,env(safe-area-inset-bottom,0px));display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid var(--theme-border,#e1e5ed);flex:none}.dpg-status{min-width:0;overflow-wrap:anywhere;font-size:12px;line-height:1.3;color:var(--theme-muted,#5a6474)}.dpg-next{min-height:44px;border:0;background:var(--drex-brand,#353abd);color:#fff;padding:7px 12px;border-radius:11px;font-size:13px;font-weight:745;cursor:pointer;flex:none}.dpg-next:disabled{background:var(--theme-surface-subtle,#eef1f7);color:var(--theme-muted,#5a6474);cursor:default}",
    ".dpg-confirm{display:grid;align-content:center;justify-items:center;gap:8px;text-align:center;min-height:8rem;padding:4px 5px}.dpg-confirm strong{font-size:16px}.dpg-confirm p{font-size:13px;color:var(--theme-muted,#5a6474);margin:0;max-width:34ch}.dpg-split{font-size:13px;font-weight:700;color:var(--theme-text,#17223b)}.dpg-back{min-height:44px;border:0;background:none;color:var(--brand-indigo-text,#3436b8);font-weight:680;font-size:12px;cursor:pointer}.dpg-root :focus-visible{outline:2px solid var(--brand-indigo-text,#3436b8);outline-offset:2px}",
    "@media(max-width:300px){.dpg-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.dpg-foot{padding-inline:10px}.dpg-next{padding-inline:7px}}@media(prefers-reduced-motion:reduce){.dpg-dialog[open],.dpg-dialog::backdrop{animation:none}.dpg-art img{display:none!important}.dpg-art .dpg-glyph{visibility:visible!important}}"
  ].join("");

  var dialog = null, origin = null, phase = null, selected = null;
  var priorOverflow = null, motion = null, requestId = null, pending = false;
  var feedback = "", op = 0, lastReceipt = null, lastGiftCount = 0;

  function bodyLock() {
    priorOverflow = [doc.body.style.getPropertyValue("overflow"), doc.body.style.getPropertyPriority("overflow")];
    doc.body.style.setProperty("overflow", "hidden");
  }
  function finish() {
    if (priorOverflow) {
      if (priorOverflow[0]) doc.body.style.setProperty("overflow", priorOverflow[0], priorOverflow[1]);
      else doc.body.style.removeProperty("overflow");
      priorOverflow = null;
    }
    if (dialog) dialog.querySelectorAll(".dpg-art img").forEach(function (img) {
      img.hidden = true; img.removeAttribute("src");
    });
    if (origin && origin.isConnected) origin.focus({ preventScroll: true });
    origin = null; selected = null; phase = null; requestId = null;
    feedback = ""; pending = false; lastReceipt = null; lastGiftCount = 0; op++;
  }
  function reduceMotion() { return !!(motion && motion.matches); }
  function renderAnimation() {
    if (!dialog || !dialog.open) return;
    dialog.querySelectorAll(".dpg-art img").forEach(function (img) {
      if (reduceMotion()) { img.hidden = true; img.removeAttribute("src"); return; }
      img.src = img.dataset.src;
    });
  }

  function init() {
    if (dialog) return dialog;
    var style = doc.createElement("style");
    style.id = "dpg-style"; style.textContent = css; doc.head.appendChild(style);
    dialog = doc.createElement("dialog");
    dialog.className = "dpg-dialog";
    dialog.setAttribute("aria-labelledby", "dpg-title");
    dialog.setAttribute("aria-describedby", "dpg-subtitle");
    dialog.innerHTML =
      '<div class="dpg-root"><span class="dpg-handle" aria-hidden="true"></span>' +
      '<header class="dpg-head"><div><h2 id="dpg-title">' + escape(tr("Regalos")) +
      '</h2><p id="dpg-subtitle">' + escape(tr("Envía un regalo al creador de esta publicación.")) +
      '</p></div><button type="button" class="dpg-close" data-dpg-close aria-label="' +
      escape(tr("Cerrar")) + '">×</button></header>' +
      '<div class="dpg-main"><span class="dpg-tag">' + escape(tr("Monedas Drex · prueba, sin dinero real")) +
      '</span><div class="dpg-grid" role="group" aria-label="' + escape(tr("Catálogo de regalos")) + '">' +
      catalog.map(function (gift) {
        return '<button type="button" class="dpg-card" data-dpg-gift="' + gift.id +
          '" aria-pressed="false"><span class="dpg-art" aria-hidden="true"><img alt="" draggable="false" data-src="' +
          gift.src + '" data-png="' + gift.png + '" hidden><span class="dpg-glyph">' + gift.glyph +
          '</span></span><span class="dpg-name">' + gift.name + '</span><span class="dpg-amount">' +
          num.format(gift.coins) + " " + escape(tr("monedas")) + "</span></button>";
      }).join("") +
      '</div><div class="dpg-confirm" hidden><strong data-dpg-confirm-title></strong>' +
      '<p data-dpg-confirm-msg></p><p class="dpg-split" data-dpg-confirm-split hidden></p>' +
      '<button type="button" class="dpg-back" data-dpg-back hidden>' + escape(tr("Volver al catálogo")) +
      "</button></div></div>" +
      '<footer class="dpg-foot"><span class="dpg-status" aria-live="polite"></span>' +
      '<button type="button" class="dpg-next" data-dpg-next disabled>' + escape(tr("Revisar regalo")) +
      "</button></footer></div>";
    dialog.querySelectorAll(".dpg-art img").forEach(function (img) {
      img.addEventListener("load", function () {
        if (dialog.open && !reduceMotion() && img.hasAttribute("src")) img.hidden = false;
      });
      img.addEventListener("error", function () {
        // El GIF aún no existe (lo genera la pista 1): probar el PNG y, si
        // tampoco está, dejar el glifo de texto.
        if (img.src && img.src.indexOf(".gif") !== -1 && img.dataset.png) {
          img.src = img.dataset.png;
        } else { img.hidden = true; }
      });
    });
    dialog.addEventListener("close", function () { if (!dialog.open) finish(); });
    dialog.addEventListener("cancel", function (e) { if (pending) e.preventDefault(); });
    dialog.addEventListener("click", function (e) {
      if (pending) return;
      if (e.target === dialog || e.target.closest("[data-dpg-close]")) { dialog.close(); return; }
      var card = e.target.closest("[data-dpg-gift]");
      if (card && phase === "select") {
        var gift = byId[card.dataset.dpgGift];
        if (!gift) return;
        if (!selected || gift.id !== selected.id) { requestId = null; feedback = ""; }
        selected = gift; paint(); return;
      }
      if (e.target.closest("[data-dpg-back]") && phase === "confirm") {
        phase = "select"; feedback = ""; paint();
        dialog.querySelector('[data-dpg-gift="' + selected.id + '"]').focus(); return;
      }
      if (e.target.closest("[data-dpg-next]") && selected) {
        if (phase === "done") { dialog.close(); return; }
        if (phase === "confirm") { send(); return; }
        phase = "confirm"; feedback = ""; paint();
      }
    });
    if (typeof root.matchMedia === "function") {
      motion = root.matchMedia("(prefers-reduced-motion: reduce)");
      if (motion.addEventListener) motion.addEventListener("change", renderAnimation);
    }
    doc.body.appendChild(dialog);
    return dialog;
  }

  function paint() {
    var reviewing = phase === "confirm", done = phase === "done";
    dialog.querySelectorAll("[data-dpg-gift]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(selected && selected.id === b.dataset.dpgGift));
    });
    dialog.querySelector(".dpg-grid").hidden = reviewing || done;
    dialog.querySelector(".dpg-confirm").hidden = !reviewing && !done;
    var title = dialog.querySelector("[data-dpg-confirm-title]");
    var msg = dialog.querySelector("[data-dpg-confirm-msg]");
    var splitEl = dialog.querySelector("[data-dpg-confirm-split]");
    if (reviewing && selected) {
      var parts = split(selected.coins);
      title.textContent = selected.name + " · " + num.format(selected.coins) + " " + tr("monedas");
      msg.textContent = tr("Se registrará en Monedas Drex de prueba. No se descontará dinero real.");
      splitEl.hidden = false;
      splitEl.textContent = tr("Para el creador: ") + num.format(parts.creator) + " · " +
        tr("Para Drex: ") + num.format(parts.platform);
    } else if (done && selected && lastReceipt) {
      title.textContent = tr("Regalo enviado");
      var lines = tr("Recibo: ") + selected.name + " · " + num.format(selected.coins) + " " + tr("monedas");
      if (lastGiftCount > 0) {
        lines += " · " + tr("Regalo n.º ") + num.format(lastGiftCount) + tr(" en esta publicación");
      }
      if (!lastReceipt.confirmed) {
        lines += " · " + tr("Se confirmará al recuperar la conexión.");
      }
      msg.textContent = lines;
      var rp = split(selected.coins);
      splitEl.hidden = false;
      splitEl.textContent = tr("Para el creador: ") + num.format(rp.creator) + " · " +
        tr("Para Drex: ") + num.format(rp.platform);
    } else {
      title.textContent = "";
      msg.textContent = "";
      splitEl.hidden = true;
      splitEl.textContent = "";
    }
    var back = dialog.querySelector("[data-dpg-back]");
    back.hidden = !reviewing; back.disabled = pending;
    var status = dialog.querySelector(".dpg-status");
    status.textContent = pending ? tr("Enviando…") : feedback ||
      (selected ? num.format(selected.coins) + " " + tr("monedas") : tr("Elige un regalo"));
    var next = dialog.querySelector("[data-dpg-next]");
    next.disabled = !selected || pending;
    next.textContent = tr(done ? "Listo" : reviewing ? "Enviar regalo" : "Revisar regalo");
    dialog.querySelector("[data-dpg-close]").disabled = pending;
  }

  function sendErrorMessage(err) {
    var code = (err && err.message) || "";
    if (code === "post-missing") return tr("Esta publicación ya no existe.");
    if (code === "post-no-author") return tr("No se pudo identificar al autor.");
    if (code === "author-mismatch") return tr("El autor de la publicación cambió.");
    if (code === "not-monetized") return tr("Este creador ya no recibe regalos.");
    if (code === "gift-unknown" || code === "gift-bad-id") return tr("Regalo no válido.");
    return tr("No se completó. Puedes reintentar.");
  }

  async function send() {
    var postId = origin && origin.dataset ? origin.dataset.dpgPost : "";
    var authorHint = origin && origin.dataset ? origin.dataset.dpgAuthor : "";
    var senderId = currentUid();
    if (!selected || pending || !idOk(postId) || !idOk(senderId)) return;
    var ticket = ++op;
    pending = true; feedback = ""; paint();
    var timer = null;
    try {
      var store = drexCloudStore();
      // Re-verificar la elegibilidad del autor en vivo (lectura fresca,
      // sin caché) antes de escribir el libro.
      var state = await Promise.race([
        getAuthorState(authorHint, true),
        new Promise(function (_, reject) {
          timer = setTimeout(function () { reject(new Error("timeout")); }, 12000);
        })
      ]);
      clearTimeout(timer); timer = null;
      if (ticket !== op) return;
      if (state !== "active") throw new Error("not-monetized");
      requestId = requestId || newRequestId();
      var result = await Promise.race([
        sendGift(store, {
          postId: postId, giftId: selected.id,
          requestId: requestId, senderId: senderId, authorHint: authorHint
        }),
        new Promise(function (_, reject) {
          timer = setTimeout(function () { reject(new Error("timeout")); }, 12000);
        })
      ]);
      if (ticket !== op) return;
      lastReceipt = { confirmed: result.confirmed, deduped: result.deduped };
      phase = "done";
      feedback = result.deduped ? tr("Este envío ya estaba registrado.") : tr("Regalo registrado.");
      try {
        lastGiftCount = await store.countForPost(postId);
      } catch (_) { lastGiftCount = 0; }
      // Refrescar el contador del botón. Las ganancias del creador las
      // recalcula la pista 2 (pull) cuando abre Ajustes → Monetización.
      try { refreshCounts(); } catch (_) {}
    } catch (err) {
      if (ticket === op) feedback = sendErrorMessage(err);
    } finally {
      clearTimeout(timer);
      if (ticket === op) {
        pending = false; paint();
        dialog.querySelector("[data-dpg-next]").focus();
      }
    }
  }

  doc.addEventListener("click", function (e) {
    if (!e.target || !e.target.closest) return;
    var trigger = e.target.closest("[data-dpg-post][data-dpg-author]");
    if (!trigger || !idOk(trigger.dataset.dpgPost) || !idOk(trigger.dataset.dpgAuthor)) return;
    var d = init();
    if (d.open || typeof d.showModal !== "function") return;
    origin = trigger; phase = "select"; selected = null;
    requestId = null; feedback = ""; lastReceipt = null; lastGiftCount = 0;
    paint();
    try {
      d.showModal(); bodyLock();
      d.querySelector(".dpg-main").scrollTop = 0;
      renderAnimation();
      d.querySelector("[data-dpg-close]").focus();
    } catch (_) { finish(); }
  });

  // Contadores en los botones ya renderizados + en los que aparezcan al
  // re-renderizar el feed (el observador solo reacciona a nodos nuevos).
  var countTimer = null;
  function scheduleCounts() {
    if (countTimer) return;
    countTimer = setTimeout(function () { countTimer = null; refreshCounts(); }, 250);
  }
  if (typeof root.MutationObserver === "function" && doc.body) {
    try {
      var observer = new root.MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          if (mutations[i].addedNodes && mutations[i].addedNodes.length) {
            scheduleCounts();
            break;
          }
        }
      });
      observer.observe(doc.body, { childList: true, subtree: true });
    } catch (_) {}
  }
  if (typeof root.setTimeout === "function") {
    root.setTimeout(function () { refreshCounts(); }, 400);
  }

  root.DrexPostGifts = Object.freeze({
    catalog: catalog, buttonHTML: buttonHTML, split: split,
    buildRecord: buildRecord, sendGift: sendGift,
    isButtonVisible: isButtonVisible,
    authorStateFromParts: authorStateFromParts,
    loadAuthorState: loadAuthorState,
    getAuthorState: getAuthorState,
    sumCreatorEarnings: sumCreatorEarnings,
    refreshCounts: refreshCounts, hydrateAuthor: hydrateAuthor,
    LEDGER_RECEIPTS: LEDGER_RECEIPTS, LEDGER_BY_AUTHOR: LEDGER_BY_AUTHOR,
    LEDGER_BY_POST: LEDGER_BY_POST, COUNTED_STATUS: COUNTED_STATUS,
    POSTS_PATH: POSTS_PATH, CURRENCY: CURRENCY
  });
})(typeof window !== "undefined" ? window : globalThis);
