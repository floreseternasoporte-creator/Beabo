/* Tests de DrexPostGifts: catálogo, reparto 50/50, idempotencia por requestId,
 * visibilidad del botón, autor derivado del registro del post, estado del
 * autor, y anclas de integración en index.html (precondición para que el
 * coordinador inserte el botón y el <script> sin editar este archivo).
 *
 * Uso: node tests/test-drex-post-gifts.js
 * No toca la red ni DrexCloud real: el libro usa un store en memoria con la
 * misma interfaz que el store DrexCloud del módulo. La sección 6 verifica el
 * contrato de datos contra drex-monetization.js (pista 2) cuando ese archivo
 * está presente en el árbol.
 */
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const moduleSrc = fs.readFileSync(path.join(repoRoot, "drex-post-gifts.js"), "utf8");
const pure = require(path.join(repoRoot, "drex-post-gifts.js"));

/* ---------- Store falso en memoria (misma interfaz que drexCloudStore) ---------- */
function fakeStore(posts, authors) {
  const receipts = new Map(); // requestId -> record
  const byAuthor = new Map(); // "authorId/requestId" -> record
  const byPost = new Map();   // "postId/requestId" -> record
  const writes = [];
  return {
    writes,
    readPost: async (postId) => posts[postId] || null,
    readReceipt: async (requestId) => receipts.get(requestId) || null,
    readAuthorParts: async (authorId) =>
      authors[authorId] || { profile: null, verifiedIndex: null, activation: null },
    writeRecord: async (kind, key, record) => {
      writes.push(kind + ":" + key);
      if (kind === "byAuthor") byAuthor.set(key, record);
      else if (kind === "byPost") byPost.set(key, record);
      else receipts.set(key, record);
    },
    countForPost: async (postId) => {
      let n = 0;
      for (const k of byPost.keys()) if (k.startsWith(postId + "/")) n++;
      return n;
    },
  };
}

const AUTHORS = {
  creator_1: {
    profile: { verified: true },
    verifiedIndex: { uid: "creator_1" },
    activation: { active: true, activatedAt: "2026-12-01T00:00:00.000Z", deactivatedAt: "", updatedAt: "2026-12-01T00:00:00.000Z" },
  },
  creator_2: {
    profile: { verified: true },
    verifiedIndex: null,
    activation: { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" },
  },
  creator_3: {
    profile: { verified: false },
    verifiedIndex: null,
    activation: { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" },
  },
  creator_4: {
    profile: { verified: true, accountStatus: "deactivated" },
    verifiedIndex: { uid: "creator_4" },
    activation: { active: true, activatedAt: "2026-12-01T00:00:00.000Z", deactivatedAt: "", updatedAt: "" },
  },
  creator_5: {
    profile: { verified: true, blocked: true, blockedUntil: Date.now() + 3600000 },
    verifiedIndex: { uid: "creator_5" },
    activation: { active: true, activatedAt: "2026-12-01T00:00:00.000Z", deactivatedAt: "", updatedAt: "" },
  },
};

async function main() {
  /* ---------- 1. Catálogo ---------- */
  assert.equal(pure.catalog.length, 6, "catálogo: 6 regalos");
  const expected = [
    ["chisporbita", "Chispórbita", 20],
    ["lunacoral", "Lunacoral", 60],
    ["cometaluz", "Cometaluz", 120],
    ["prismaleta", "Prismaleta", 240],
    ["coronova", "Coronova", 500],
    ["orbitabismo", "Orbitabismo", 1000],
  ];
  assert.deepEqual(
    pure.catalog.map((g) => [g.id, g.name, g.coins]),
    expected,
    "catálogo canónico (continuidad con el prototipo 5fb9e00)"
  );
  assert.equal(new Set(pure.catalog.map((g) => g.id)).size, 6, "ids únicos");
  assert.equal(new Set(pure.catalog.map((g) => g.name)).size, 6, "nombres únicos");
  assert.ok(pure.catalog.every((g) => g.coins > 0 && g.coins % 2 === 0), "precios pares");
  assert.ok(
    pure.catalog.every((g) => g.src === "assets/drex-gifts/" + g.id + ".gif"),
    "el <img> apunta al .gif de la pista 1"
  );
  assert.ok(
    pure.catalog.every((g) => g.png === "assets/drex-gifts/" + g.id + ".png"),
    "respaldo .png"
  );
  assert.ok(Object.isFrozen(pure.catalog), "catálogo congelado");

  /* ---------- 2. Reparto 50/50 exacto ---------- */
  for (const g of pure.catalog) {
    const s = pure.split(g.coins);
    assert.equal(s.creator, g.coins / 2, g.id + ": creador 50%");
    assert.equal(s.platform, g.coins / 2, g.id + ": Drex 50%");
    assert.equal(s.creator + s.platform, g.coins, g.id + ": la suma es el precio");
  }
  assert.deepEqual(pure.split(0), { creator: 0, platform: 0, total: 0 });

  /* ---------- 3. buildRecord: forma del contrato con la pista 2 ---------- */
  const rec = pure.buildRecord({
    requestId: "req-1", postId: "post_1", giftId: "lunacoral",
    senderId: "fan_1", authorId: "creator_1", now: 1796800000000,
  });
  assert.equal(rec.id, "req-1", "id = requestId");
  assert.equal(rec.requestId, "req-1");
  assert.equal(rec.priceCoins, 60);
  assert.equal(rec.creatorShareCoins, 30);
  assert.equal(rec.drexShareCoins, 30);
  assert.equal(rec.currency, "coins");
  assert.equal(rec.settlement, "drex-coins-test");
  assert.equal(rec.status, "confirmed", "solo 'confirmed' suma en la pista 2");
  assert.equal(rec.createdAt, 1796800000000);
  assert.equal(rec.createdAtIso, new Date(1796800000000).toISOString());
  assert.throws(() => pure.buildRecord({
    requestId: "req-1", postId: "post_1", giftId: "no-existe",
    senderId: "fan_1", authorId: "creator_1",
  }), /gift-unknown/);
  assert.throws(() => pure.buildRecord({
    requestId: "req-1", postId: 'post"><svg', giftId: "lunacoral",
    senderId: "fan_1", authorId: "creator_1",
  }), /gift-bad-id/);

  /* ---------- 4. Estado del autor (desde lo que el visor puede leer) ---------- */
  assert.equal(pure.authorStateFromParts(AUTHORS.creator_1), "active", "activado + verificado");
  assert.equal(pure.authorStateFromParts(AUTHORS.creator_2), "eligible", "verificado sin activar");
  assert.equal(pure.authorStateFromParts(AUTHORS.creator_3), "ineligible", "sin verificar");
  assert.equal(pure.authorStateFromParts(AUTHORS.creator_4), "unavailable", "cuenta desactivada");
  assert.equal(pure.authorStateFromParts(AUTHORS.creator_5), "unavailable", "bloqueo vigente");
  assert.equal(pure.authorStateFromParts({}), "ineligible", "autor desconocido");
  const store0 = fakeStore({}, AUTHORS);
  assert.equal(await pure.loadAuthorState(store0, "creator_1"), "active");
  assert.equal(await pure.loadAuthorState(store0, "creator_2"), "eligible");
  await assert.rejects(pure.loadAuthorState(store0, "no-id-válido-!!!"), /gift-bad-id/);

  /* ---------- 5. Libro: envío, idempotencia, autor derivado ---------- */
  const posts = {
    post_1: { id: "post_1", authorId: "creator_1", content: "hola" },
    post_2: { id: "post_2", authorId: "creator_2" },
  };
  const store = fakeStore(posts, AUTHORS);
  const input = {
    postId: "post_1", giftId: "chisporbita", requestId: "req-abc",
    senderId: "fan_1", authorHint: "creator_1",
  };
  const r1 = await pure.sendGift(store, input);
  assert.equal(r1.deduped, false);
  assert.equal(r1.receipt.authorId, "creator_1", "autor derivado del registro del post");
  assert.equal(r1.receipt.creatorShareCoins, 10);
  assert.equal(r1.receipt.drexShareCoins, 10);
  assert.equal(r1.confirmed, true);
  assert.equal(r1.indexPending, false);
  assert.equal(store.writes.length, 3, "tres escrituras: receipts + byAuthor + byPost");
  assert.ok(store.writes.includes("receipts:req-abc"), "canónico postGiftReceipts/<requestId>");
  assert.ok(store.writes.includes("byAuthor:creator_1/req-abc"));
  assert.ok(store.writes.includes("byPost:post_1/req-abc"));
  assert.equal(await store.countForPost("post_1"), 1);

  // Reintento con el mismo requestId: no debita dos veces.
  const r2 = await pure.sendGift(store, input);
  assert.equal(r2.deduped, true, "reintento marcado como duplicado");
  assert.equal(r2.receipt.requestId, "req-abc");
  assert.equal(store.writes.length, 3, "el reintento no escribe de nuevo");
  assert.equal(await store.countForPost("post_1"), 1, "el contador no se duplica");

  // Otro requestId: segundo envío legítimo.
  const r3 = await pure.sendGift(store, { ...input, requestId: "req-def", giftId: "coronova" });
  assert.equal(r3.deduped, false);
  assert.equal(r3.receipt.priceCoins, 500);
  assert.equal(await store.countForPost("post_1"), 2);

  // El autor se deriva del post, no del cliente: hint distinto -> aborta.
  const store2 = fakeStore(posts, AUTHORS);
  await assert.rejects(
    pure.sendGift(store2, { ...input, authorHint: "atacante_9" }),
    /author-mismatch/,
    "hint distinto al autor del registro"
  );
  assert.equal(store2.writes.length, 0, "sin escrituras ante discrepancia de autor");

  // Post inexistente -> aborta sin escribir.
  await assert.rejects(
    pure.sendGift(store2, { ...input, postId: "post_fantasma" }),
    /post-missing/
  );
  assert.equal(store2.writes.length, 0);

  // Un índice secundario caído no invalida el envío (el canónico existe).
  const flaky = fakeStore(posts, AUTHORS);
  const origWrite = flaky.writeRecord;
  flaky.writeRecord = async (kind, key, record) => {
    if (kind === "byAuthor") throw new Error("byAuthor caído");
    return origWrite(kind, key, record);
  };
  const r4 = await pure.sendGift(flaky, { ...input, requestId: "req-flaky" });
  assert.equal(r4.deduped, false);
  assert.equal(r4.indexPending, true, "índice por autor pendiente, envío válido");
  assert.equal(await flaky.countForPost("post_1"), 1, "el canónico y el índice por post sí quedaron");

  // Estimado del creador (lo que lee la pista 2): solo "confirmed".
  assert.equal(pure.sumCreatorEarnings([
    { creatorShareCoins: 10, status: "confirmed" },
    { creatorShareCoins: 250, status: "confirmed", authorId: "creator_1" },
    { priceCoins: 60, status: "confirmed" },
    { creatorShareCoins: 999, status: "refunded" },
    { creatorShareCoins: "no", status: "confirmed" },
    null,
  ], "creator_1"), 290, "10 + 250 + 30 derivado de priceCoins; refunded fuera");

  /* ---------- 6. Contrato de datos contra la pista 2 ---------- */
  const monPath = path.join(repoRoot, "drex-monetization.js");
  if (fs.existsSync(monPath)) {
    const mon = require(monPath);
    assert.equal(mon.LEDGER_PATHS.receipts, pure.LEDGER_RECEIPTS, "misma ruta canónica");
    assert.equal(mon.LEDGER_PATHS.byAuthor, pure.LEDGER_BY_AUTHOR, "mismo índice por autor");
    assert.equal(mon.COUNTED_STATUS, pure.COUNTED_STATUS, "mismo estado contado");
    const earn = mon.sumEarnings([rec], "creator_1");
    assert.equal(earn.estimated, 30, "la pista 2 suma el estimado desde mi recibo");
    assert.equal(earn.counted, 1);
    assert.equal(mon.sumEarnings([{ ...rec, status: "recorded" }], "creator_1").estimated, 0,
      "un recibo 'recorded' NO sumaría: por eso el estado es 'confirmed'");
    console.log("  (contrato verificado contra drex-monetization.js presente en el árbol)");
  } else {
    console.log("  (AVISO: drex-monetization.js ausente; el contrato con la pista 2 no se verificó aquí)");
  }

  /* ---------- 7. Visibilidad del botón (decisión pura) ---------- */
  const post = { id: "post_1", authorId: "creator_1" };
  assert.equal(pure.isButtonVisible("fan_1", post, "active"), true, "autor monetizado, otro usuario");
  assert.equal(pure.isButtonVisible("fan_1", post, "eligible"), false, "elegible pero no activo");
  assert.equal(pure.isButtonVisible("fan_1", post, "ineligible"), false);
  assert.equal(pure.isButtonVisible("fan_1", post, "unknown"), false, "sin estado: oculto");
  assert.equal(pure.isButtonVisible("creator_1", post, "active"), false, "propio post");
  assert.equal(pure.isButtonVisible("", post, "active"), false, "sin sesión");
  assert.equal(pure.isButtonVisible("fan_1", { id: "post_1" }, "active"), false, "sin autor");
  assert.equal(pure.isButtonVisible("fan_1", { id: 'x"><svg', authorId: "creator_1" }, "active"), false, "id inválido");

  /* ---------- 8. buttonHTML + hidratación con DrexCloud simulado ---------- */
  const ctx6 = makeBrowserContext({ withCloud: true, withCards: true });
  const m = ctx6.w.DrexPostGifts;
  // Estado unknown: no muestra y dispara la carga.
  assert.equal(m.buttonHTML(post, { uid: "fan_1" }), "");
  await new Promise((r) => setTimeout(r, 20));
  // Tras la carga (creator_1 activo), el botón aparece.
  const html = m.buttonHTML(post, { uid: "fan_1" });
  assert.match(html, /drex-post-gift-trigger/);
  assert.match(html, /<svg[^>]*viewBox="0 0 24 24"/);
  assert.match(html, /data-dpg-post="post_1"/);
  assert.match(html, /data-dpg-author="creator_1"/);
  assert.equal(m.buttonHTML(post, { uid: "creator_1" }), "", "propio post: sin botón");
  assert.equal(m.buttonHTML({ ...post, authorId: "creator_2" }, { uid: "fan_1" }), "", "autor no activo");
  // La hidratación insertó el botón en la tarjeta ya renderizada de creator_1.
  assert.equal(ctx6.fakeCards[0]._bar.children.length, 1, "hidratación: botón insertado");
  assert.equal(
    ctx6.fakeCards[0]._bar.children[0].attrs["data-dpg-post"], "post_1",
    "hidratación: botón del post correcto"
  );
  // Re-hidratar no duplica.
  m.hydrateAuthor("creator_1");
  assert.equal(ctx6.fakeCards[0]._bar.children.length, 1, "hidratación idempotente");

  /* ---------- 9. Flujo de la hoja: selección, confirmación, envío, recibo ---------- */
  const ctx = makeBrowserContext({ withCloud: true });
  const g = ctx.w.DrexPostGifts;
  const origin = { ...el(), isConnected: true, dataset: { dpgPost: "post_1", dpgAuthor: "creator_1" } };
  ctx.doc.listener({ target: { closest: (q) => (q === "[data-dpg-post][data-dpg-author]" ? origin : null) } });
  assert.equal(ctx.dialog.open, true, "la hoja se abre");
  const next = "[data-dpg-next]";
  assert.equal(ctx.nodes.get(next).disabled, true, "sin selección no se puede revisar");
  ctx.click("[data-dpg-gift]", ctx.cards[0]);
  assert.equal(ctx.cards[0].attrs["aria-pressed"], "true");
  ctx.click(next); // -> confirm
  assert.match(ctx.nodes.get("[data-dpg-confirm-split]").textContent, /Para el creador: 10/);
  assert.match(ctx.nodes.get("[data-dpg-confirm-split]").textContent, /Para Drex: 10/);
  assert.equal(ctx.nodes.get(next).textContent, "Enviar regalo");
  ctx.click(next); // -> send (async; re-verifica al autor y escribe el libro)
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(ctx.nodes.get(next).textContent, "Listo", "envío completado");
  assert.match(ctx.nodes.get("[data-dpg-confirm-msg]").textContent, /Recibo:/);
  assert.match(ctx.nodes.get("[data-dpg-confirm-msg]").textContent, /Regalo n\.º 1 en esta publicación/);
  assert.equal(ctx.cloudWrites.length, 3, "libro: receipts + byAuthor + byPost");
  const saved = ctx.cloudWrites.find((x) => x.path === "postGiftReceipts/test-request-id-1");
  assert.ok(saved, "recibo canónico postGiftReceipts/<requestId>");
  assert.equal(saved.value.authorId, "creator_1", "autor del registro del post");
  assert.equal(saved.value.priceCoins, 20);
  assert.equal(saved.value.creatorShareCoins, 10);
  assert.equal(saved.value.drexShareCoins, 10);
  assert.equal(saved.value.status, "confirmed");
  assert.ok(ctx.cloudWrites.find((x) => x.path === "postGiftReceiptsByAuthor/creator_1/test-request-id-1"),
    "índice por autor (lo lee la pista 2)");
  assert.ok(ctx.cloudWrites.find((x) => x.path === "postGiftReceiptsByPost/post_1/test-request-id-1"),
    "índice por post (contador)");
  // Cerrar con "Listo" y comprobar que el foco vuelve al botón.
  ctx.click(next);
  assert.equal(ctx.dialog.open, false);
  assert.ok(origin.focused, "el foco vuelve al botón");

  /* ---------- 10. Contador del botón ---------- */
  const ctxCount = makeBrowserContext({ withCloud: true, withTriggerButtons: true });
  const gc = ctxCount.w.DrexPostGifts;
  await gc.refreshCounts();
  assert.equal(ctxCount.triggerButtons[0]._countSpan.textContent, "2", "contador leído del índice por post");
  assert.equal(ctxCount.triggerButtons[0]._countSpan.hidden, false);

  /* ---------- 11. Anclas de integración en index.html ---------- */
  const indexHtml = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
  assert.equal(
    indexHtml.split("${drexViewsOwnBadgeForNote(note,user)}").length, 2,
    "ancla única: insertar el botón antes de ${drexViewsOwnBadgeForNote(note,user)}"
  );
  assert.equal(
    indexHtml.split("onclick=\"toggleSavePost('${safeId}', this)\"").length, 2,
    "el botón de guardar (anterior al punto de inserción) es único"
  );
  assert.equal(
    indexHtml.split('<script defer src="drex-cloud.js').length, 2,
    "ancla única para el <script> tras drex-cloud.js"
  );
  assert.ok(indexHtml.includes('data-drex-defer="feed"'), "el bloque feed existe");
  assert.ok(indexHtml.includes("buildDrexPostCardHTML"), "render del post existe");

  /* ---------- 12. Higiene de estilo ---------- */
  assert.ok(!/[\u{1F000}-\u{1FAFF}]/u.test(moduleSrc), "cero emojis en el módulo");
  assert.ok(!moduleSrc.includes("tailwind"), "sin referencias a Tailwind");
  assert.ok(!moduleSrc.includes("DREX_POST_GIFTS_PREVIEW"), "sin modo demo del prototipo");
  assert.ok(!moduleSrc.includes("sandbox"), "sin adaptador sandbox del prototipo");
  assert.ok(moduleSrc.includes("prefers-reduced-motion"), "respeta prefers-reduced-motion");

  console.log(
    "Drex regalos: catálogo 6 (mismos nombres/precios del prototipo), reparto 50/50 exacto, " +
    "libro idempotente por requestId en 3 índices, autor derivado del post, botón solo con " +
    "monetización activa y nunca en el propio post, hoja 55vh con recibo y contador; " +
    "anclas únicas en index.html."
  );
}

/* ---------- Contexto de navegador falso para la parte DOM ---------- */
function el() {
  return {
    style: {}, hidden: false, dataset: {}, focused: false,
    attrs: {}, children: [],
    focus() { this.focused = true; },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] || null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild(c) { this.children.push(c); return c; },
  };
}

function fakeCard(postId, authorId) {
  const bar = {
    children: [],
    querySelector(sel) {
      if (sel === ".drex-post-gift-trigger") {
        return this.children.find((c) => c.className && c.className.includes("drex-post-gift-trigger")) || null;
      }
      return null;
    },
    appendChild(node) { this.children.push(node); return node; },
  };
  const card = {
    getAttribute(name) { return name === "data-note-id" ? postId : null; },
    querySelector(sel) {
      if (sel === ".drex-post-actions") return bar;
      if (sel === '[data-author-id="' + authorId + '"]') return {};
      return null;
    },
    _bar: bar,
  };
  return card;
}

function fakeTriggerButton(postId) {
  const span = el();
  const btn = el();
  btn.dataset = { dpgPost: postId };
  btn.attrs["data-dpg-post"] = postId;
  btn._countSpan = span;
  btn.querySelector = (sel) => (sel === "[data-dpg-count]" ? span : null);
  return btn;
}

function makeBrowserContext(opts) {
  opts = opts || {};
  const nodes = new Map();
  const cards = [];
  const images = [];
  const ent = {};
  ["chisporbita", "lunacoral", "cometaluz", "prismaleta", "coronova", "orbitabismo"].forEach((id) => {
    const c = el();
    c.dataset.dpgGift = id;
    cards.push(c);
    nodes.set('[data-dpg-gift="' + id + '"]', c);
  });
  for (const s of [".dpg-main", ".dpg-grid", ".dpg-confirm", "[data-dpg-confirm-title]",
    "[data-dpg-confirm-msg]", "[data-dpg-confirm-split]", "[data-dpg-back]",
    ".dpg-status", "[data-dpg-next]", "[data-dpg-close]"]) nodes.set(s, el());
  const dialog = {
    ...el(), open: false,
    addEventListener(n, f) { ent[n] = f; },
    querySelectorAll(q) { return q.includes("img") ? images : cards; },
    querySelector(s) { assert(nodes.has(s), "selector inesperado: " + s); return nodes.get(s); },
    showModal() { this.open = true; },
    close() { this.open = false; ent.close(); },
  };
  let overflow = "scroll";
  const fakeCards = opts.withCards ? [fakeCard("post_1", "creator_1")] : [];
  const triggerButtons = opts.withTriggerButtons ? [fakeTriggerButton("post_1")] : [];
  const doc = {
    listener: null,
    head: { appendChild() {} },
    body: {
      appendChild() {},
      style: {
        getPropertyValue() { return overflow; },
        getPropertyPriority() { return ""; },
        setProperty(_, v) { overflow = v; },
        removeProperty() { overflow = ""; },
      },
    },
    createElement(t) {
      if (t === "dialog") return dialog;
      if (t === "style") {
        const s = el();
        let text = "";
        Object.defineProperty(s, "textContent", { get: () => text, set: (v) => { text = v; } });
        return s;
      }
      const n = el();
      if (t === "button") {
        n._countSpan = el();
        n.querySelector = (sel) => (sel === "[data-dpg-count]" ? n._countSpan : null);
      }
      return n;
    },
    addEventListener(_, cb) { this.listener = cb; },
    querySelectorAll(sel) {
      if (sel === "[data-note-id]") return fakeCards;
      if (sel.startsWith(".drex-post-gift-trigger")) return triggerButtons;
      return [];
    },
    querySelector() { return null; },
  };
  const cloudWrites = [];
  const cloudData = {
    "communityNotes/post_1": { id: "post_1", authorId: "creator_1", content: "hola" },
    "users/creator_1": { verified: true },
    "users/creator_1/monetization": { active: true, activatedAt: "2026-12-01T00:00:00.000Z", deactivatedAt: "", updatedAt: "2026-12-01T00:00:00.000Z" },
    "verifiedUsers/creator_1": { uid: "creator_1" },
    "users/creator_2": { verified: true },
    "users/creator_2/monetization": { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" },
    "verifiedUsers/creator_2": null,
  };
  // Dos recibos previos en post_1 para probar el contador.
  if (opts.withTriggerButtons) {
    cloudWrites.push(
      { path: "postGiftReceiptsByPost/post_1/req-old-1", value: { requestId: "req-old-1" } },
      { path: "postGiftReceiptsByPost/post_1/req-old-2", value: { requestId: "req-old-2" } },
    );
  }
  const fakeDb = {
    ref(p) {
      return {
        once: async () => ({ val: () => {
          if (cloudData[p] !== undefined && cloudData[p] !== null) return cloudData[p];
          // Lectura por prefijo (índice por post): reconstruir desde escrituras.
          const out = {};
          for (const w of cloudWrites) {
            if (w.path.startsWith(p + "/")) out[w.path.slice(p.length + 1)] = w.value;
          }
          return Object.keys(out).length ? out : null;
        } }),
        set: async (value) => { cloudWrites.push({ path: p, value }); cloudData[p] = value; },
      };
    },
  };
  const w = {
    document: doc, window: null,
    crypto: { randomUUID: () => "test-request-id-1" },
    setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  w.window = w;
  if (opts.withCloud) {
    w.DrexCloud = {
      auth: () => ({ currentUser: { uid: "fan_1" } }),
      database: () => fakeDb,
    };
  }
  vm.runInNewContext(moduleSrc, w);
  const hit = (sel, target) => ({ target: { closest: (q) => (q === sel ? target : null) } });
  const click = (s, n) => ent.click(hit(s, n || nodes.get(s)));
  return {
    w, dialog, ent, nodes, cards, doc, cloudWrites, fakeCards, triggerButtons,
    click,
    overflow: () => overflow,
  };
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
