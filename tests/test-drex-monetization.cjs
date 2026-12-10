"use strict";
/* Tests de DrexMonetization (pista 2): regla de elegibilidad, reparto 50/50,
   lectura de ganancias desde el libro, estados, idempotencia de activación
   y vista de Ajustes → Monetización (sin emojis, solo clases de index.html).
   No toca la red ni cuentas reales: DrexCloud es un doble en memoria. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.join(__dirname, "..");
const mod = require("../drex-monetization.js");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const jsSrc = fs.readFileSync(path.join(root, "drex-monetization.js"), "utf8");

/* ---------- 1. Regla de elegibilidad ---------- */
assert.equal(mod.checkEligibility({}).state, "unavailable");
assert.deepEqual(mod.checkEligibility({}).reasons, ["signin"]);
assert.equal(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: true, accountBlocked: true }).state, "unavailable");
assert.deepEqual(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: true, accountBlocked: true }).reasons, ["account-blocked"]);
assert.equal(mod.checkEligibility({ signedIn: true, emailVerified: false, verified: false }).state, "ineligible");
assert.deepEqual(mod.checkEligibility({ signedIn: true, emailVerified: false, verified: false }).reasons, ["email", "identity"]);
assert.equal(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: false }).state, "ineligible");
assert.deepEqual(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: false }).reasons, ["identity"]);
assert.equal(mod.checkEligibility({ signedIn: true, emailVerified: false, verified: true }).state, "ineligible");
assert.equal(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: true }).state, "eligible");
assert.deepEqual(mod.checkEligibility({ signedIn: true, emailVerified: true, verified: true }).checks,
  { signedIn: true, accountActive: true, emailVerified: true, identityVerified: true });

/* ---------- 2. Edad desde birthday (solo informativa) ---------- */
const day = 86400000;
const now = Date.UTC(2026, 11, 9);
assert.equal(mod.ageFromBirthday("2008-12-09", now), 18); // cumple 18 justo hoy
assert.equal(mod.ageFromBirthday("2008-12-10", now), 17); // cumple mañana
assert.equal(mod.ageFromBirthday("2000-01-01", now), 26);
assert.equal(mod.ageFromBirthday("2026-02-30", now), null); // fecha imposible
assert.equal(mod.ageFromBirthday("no-fecha", now), null);
assert.equal(mod.ageFromBirthday(null, now), null);
assert.equal(mod.ageFromBirthday("2008-12-09", now + 1000 * 60 * 60 * 24), 18);

/* ---------- 3. Reparto 50/50 ---------- */
for (const price of [20, 60, 120, 240, 500, 1000]) {
  const s = mod.splitCoins(price);
  assert.equal(s.creator, price / 2, "creador " + price);
  assert.equal(s.drex, price / 2, "drex " + price);
  assert.equal(s.creator + s.drex, price);
}
assert.deepEqual(mod.splitCoins(25), { creator: 12, drex: 13 }); // impar: sobra para Drex
assert.deepEqual(mod.splitCoins(1), { creator: 0, drex: 1 });
assert.equal(mod.splitCoins(0).creator, 0);
assert.equal(mod.splitCoins(-5), null);
assert.equal(mod.splitCoins(10.5), null);
assert.equal(mod.splitCoins("20"), null);

/* ---------- 4. Ganancias desde el libro ---------- */
const receipts = {
  r1: { id: "r1", status: "confirmed", authorId: "u1", priceCoins: 20, creatorShareCoins: 10, drexShareCoins: 10 },
  r2: { id: "r2", status: "confirmed", authorId: "u1", priceCoins: 60, creatorShareCoins: 30, drexShareCoins: 30 },
  r3: { id: "r3", status: "confirmed", authorId: "u1", priceCoins: 120 }, // sin share: se deriva
  r4: { id: "r4", status: "refunded", authorId: "u1", priceCoins: 500, creatorShareCoins: 250 },
  r5: { id: "r5", status: "reversed", authorId: "u1", priceCoins: 500, creatorShareCoins: 250 },
  r6: { id: "r6", status: "confirmed", authorId: "u2", priceCoins: 1000, creatorShareCoins: 500 },
  r7: { id: "r7", status: "confirmed", authorId: "u1", priceCoins: "veinte" },
  r8: null,
  r9: { id: "r9", status: "pending", authorId: "u1", priceCoins: 20, creatorShareCoins: 10 }
};
const sum = mod.sumEarnings(receipts, "u1");
assert.equal(sum.estimated, 10 + 30 + 60); // r1+r2+r3 derivado
assert.equal(sum.pending, sum.estimated); // nada liquidado: todo pendiente
assert.equal(sum.available, 0); // aún no retirable, siempre 0
assert.equal(sum.counted, 3);
assert.equal(sum.ignored, 6); // refunded, reversed, otro autor, mal formado, null, pending
assert.deepEqual(mod.sumEarnings(null, "u1"), { estimated: 0, pending: 0, available: 0, counted: 0, ignored: 0 });
assert.deepEqual(mod.sumEarnings({}, "u1"), { estimated: 0, pending: 0, available: 0, counted: 0, ignored: 0 });
assert.deepEqual(mod.sumEarnings([{ status: "confirmed", authorId: "u1", priceCoins: 20 }], "u1").estimated, 10);

/* ---------- 5. Formato y activación ---------- */
assert.equal(mod.formatCoins(1), "1 moneda");
assert.equal(mod.formatCoins(40), "40 monedas");
assert.equal(mod.formatCoins(0), "0 monedas");
assert.equal(mod.formatCoins(-1), "—");
assert.equal(mod.formatCoins("40"), "—");
assert.deepEqual(mod.normalizeActivation(null), { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" });
assert.deepEqual(mod.normalizeActivation({ active: true, activatedAt: "2026-12-09T00:00:00.000Z" }),
  { active: true, activatedAt: "2026-12-09T00:00:00.000Z", deactivatedAt: "", updatedAt: "" });
assert.deepEqual(mod.normalizeActivation({ active: "yes" }).active, false);

/* ---------- 6. Flujo en navegador (doble de DrexCloud + DOM mínimo) ---------- */
class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.handlers = {};
    this._cls = new Set(); this.style = {}; this.dataset = {}; this.own = "";
    this.disabled = false; this.hidden = false;
  }
  get className() { return [...this._cls].join(" "); }
  set className(v) { this._cls = new Set(String(v || "").split(/\s+/).filter(Boolean)); }
  get classList() {
    const self = this;
    return {
      add: (...t) => t.forEach(x => self._cls.add(x)),
      remove: (...t) => t.forEach(x => self._cls.delete(x)),
      contains: t => self._cls.has(t),
      toggle: (t, f) => (f === undefined ? !self._cls.has(t) : f) ? self._cls.add(t) : self._cls.delete(t)
    };
  }
  append(...parts) { this.children.push(...parts); return this; }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...parts) { this.children = [...parts]; }
  setAttribute(k, v) { this["attr:" + k] = v; }
  getAttribute(k) { return this["attr:" + k]; }
  addEventListener(ev, cb) { this.handlers[ev] = cb; }
  set textContent(v) { this.own = String(v); this.children = []; }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(" "); }
  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html || ""; }
  querySelectorAll(sel) {
    const out = [];
    const walk = n => {
      for (const c of n.children || []) {
        if (sel === "button" && c.tag === "button") out.push(c);
        else if (sel.startsWith(".") && c._cls && c._cls.has(sel.slice(1))) out.push(c);
        else if (sel.startsWith("#") && c.id === sel.slice(1)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  focus() { this.focused = true; }
}
function deepGet(store, p) {
  let cur = store;
  for (const seg of p.split("/")) { if (cur == null) return null; cur = cur[seg]; }
  return cur === undefined ? null : JSON.parse(JSON.stringify(cur));
}
function deepSet(store, p, v) {
  const segs = p.split("/");
  let cur = store;
  for (let i = 0; i < segs.length - 1; i++) { cur[segs[i]] = cur[segs[i]] || {}; cur = cur[segs[i]]; }
  cur[segs[segs.length - 1]] = JSON.parse(JSON.stringify(v));
}
function makeWorld(store, user) {
  const writes = [];
  const document = {
    body: new Element("body"),
    createElement: tag => new Element(tag),
    activeElement: null
  };
  const DrexCloud = {
    auth: () => ({
      get currentUser() { return user; },
      onAuthStateChanged: () => () => {}
    }),
    database: () => ({
      ref: p => ({
        once: async () => ({ val: () => deepGet(store, p) }),
        set: async v => { writes.push(p); deepSet(store, p, v); }
      })
    })
  };
  const window = { document, location: { origin: "https://example.test" } };
  const context = { window, document, DrexCloud, Intl, Date, URL, console };
  vm.runInNewContext(jsSrc, context);
  return { window, document, writes, store };
}
const tick = () => new Promise(r => setTimeout(r, 0));
const click = (rootEl, label) => {
  const b = rootEl.querySelectorAll("button").find(x => (x.textContent || "").trim() === label);
  assert(b, "botón no encontrado: " + label);
  return b.handlers.click();
};
const findView = document => document.body.children.find(c => c.id === "monetization-settings-view");

(async () => {
  /* Usuario elegible con dos regalos confirmados (20 y 60 monedas). */
  const store = {
    users: { u1: { verified: true, followersCount: 120, birthday: "2000-05-01" } },
    postGiftReceiptsByAuthor: {
      u1: {
        r1: { id: "r1", status: "confirmed", authorId: "u1", priceCoins: 20, creatorShareCoins: 10 },
        r2: { id: "r2", status: "confirmed", authorId: "u1", priceCoins: 60, creatorShareCoins: 30 }
      }
    }
  };
  const user = { uid: "u1", emailVerified: true };
  const w = makeWorld(store, user);
  const trigger = new Element("button");
  w.window.openMonetizationSettings(trigger);
  await tick(); await tick();
  const view = findView(w.document);
  assert(view, "la vista debe crearse");
  assert.match(view.textContent, /Tu cuenta es elegible/);
  assert.match(view.textContent, /40 monedas/); // 10 + 30 estimadas
  assert.match(view.textContent, /Aún no retirable/);
  assert.match(view.textContent, /Actualizado:/);
  assert.match(view.textContent, /Estimado/);
  assert.doesNotMatch(view.textContent, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u); // cero emojis
  // Solo clases ya presentes en index.html.
  const used = new Set();
  const walk = n => { (n._cls || []).forEach(t => used.add(t)); (n.children || []).forEach(walk); };
  walk(view);
  for (const token of used) assert(html.includes(token), "clase no presente en index.html: " + token);

  // Activación en dos pasos, idempotente.
  click(view, "Activar monetización");
  assert.match(view.textContent, /¿Activar los regalos\?/);
  assert.equal(w.writes.length, 0); // confirmar todavía no escribe
  click(view, "Cancelar");
  assert.match(view.textContent, /Tu cuenta es elegible/);
  click(view, "Activar monetización");
  await click(view, "Confirmar activación");
  await tick(); await tick();
  assert.equal(w.writes.length, 1, "una sola escritura al activar");
  assert.equal(w.writes[0], "users/u1/monetization");
  assert.match(view.textContent, /Regalos activados/);
  assert.equal(deepGet(store, "users/u1/monetization").active, true);

  // Reabrir: ya activa, no vuelve a escribir al pulsar Actualizar.
  w.window.closeMonetizationSettings();
  w.window.openMonetizationSettings(trigger);
  await tick(); await tick();
  const view2 = findView(w.document);
  assert.match(view2.textContent, /Regalos activados/);
  click(view2, "Actualizar");
  await tick(); await tick();
  assert.equal(w.writes.length, 1, "actualizar no escribe");

  // Desactivar en dos pasos.
  click(view2, "Desactivar");
  assert.match(view2.textContent, /¿Desactivar los regalos\?/);
  await click(view2, "Desactivar");
  await tick(); await tick();
  assert.equal(w.writes.length, 2);
  assert.equal(deepGet(store, "users/u1/monetization").active, false);
  assert.match(view2.textContent, /Tu cuenta es elegible/);

  // Usuario no elegible (sin Drex Verify): no hay botón de activar.
  const store2 = { users: { u2: { verified: false, followersCount: 3 } } };
  const w2 = makeWorld(store2, { uid: "u2", emailVerified: true });
  w2.window.openMonetizationSettings(trigger);
  await tick(); await tick();
  const view3 = findView(w2.document);
  assert.match(view3.textContent, /aún no es elegible/);
  assert.match(view3.textContent, /verifica tu identidad/);
  assert.equal(view3.querySelectorAll("button").some(b => b.textContent === "Activar monetización"), false);
  assert.equal(w2.writes.length, 0);
  // activate() directo rechaza sin escribir.
  const res = await w2.window.DrexMonetization.activate();
  assert.equal(res.ok, false);
  assert.equal(res.wrote, false);
  assert.equal(w2.writes.length, 0);

  // Sin sesión: no disponible.
  const w3 = makeWorld({}, null);
  w3.window.openMonetizationSettings(trigger);
  await tick(); await tick();
  assert.match(findView(w3.document).textContent, /Inicia sesión/);

  // Cuenta desactivada: no disponible aunque esté verificada.
  const store4 = { users: { u4: { verified: true, accountStatus: "deactivated" } } };
  const w4 = makeWorld(store4, { uid: "u4", emailVerified: true });
  w4.window.openMonetizationSettings(trigger);
  await tick(); await tick();
  assert.match(findView(w4.document).textContent, /no puede usar la monetización/);

  console.log("Monetización: elegibilidad, reparto 50/50, libro de regalos, estados, activación idempotente y vista de Ajustes verificados.");
})().catch(e => { console.error(e); process.exitCode = 1; });
