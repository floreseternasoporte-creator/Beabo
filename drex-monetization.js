/* DrexMonetization — Ajustes → Monetización (regalos en publicaciones).
 *
 * Lee el estado real de la cuenta (sesión Cognito, correo verificado,
 * Drex Verify, estado de cuenta) y las ganancias ESTIMADAS en Monedas Drex
 * desde el libro de recibos de regalos. No hay dinero real: sin cobros con
 * tarjeta, sin retiros, sin conversión a dólares. Las cifras son estimadas
 * y la parte disponible es siempre 0 ("Aún no retirable").
 *
 * Contrato del libro (compartido con la pista 3, regalos en publicaciones):
 * cada envío confirmado escribe el mismo recibo en
 *   postGiftReceipts/<receiptId>
 *   postGiftReceiptsByAuthor/<authorUid>/<receiptId>
 * con forma {id, requestId, postId, giftId, giftName, priceCoins,
 * creatorShareCoins, drexShareCoins, senderId, authorId,
 * status:"confirmed", createdAt}. Reparto 50/50: creatorShareCoins =
 * floor(priceCoins/2). Solo status "confirmed" suma; "refunded" y
 * "reversed" se excluyen. Ver docs/monetization-eligibility.md.
 *
 * INTEGRACIÓN (index.html, la hace el coordinador; NO editar aquí):
 * 1) Script, junto a los demás <script defer src="..."> locales:
 *      <script defer src="drex-monetization.js?v=2026-12-10T04:18:48Z"></script>
 * 2) Fila en Ajustes, justo ANTES del botón id="pagos-settings-card"
 *    (ancla: <button type="button" id="pagos-settings-card"):
 *      <button type="button" onclick="openMonetizationSettings(this)" id="drex-monetization-settings" class="w-full px-4 py-4 flex items-center gap-4 text-left active:bg-[var(--theme-surface-subtle)]"><svg aria-hidden="true" class="w-7 h-7 shrink-0 text-[var(--theme-text)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12v8H4v-8M2 7h20v5H2zm10 0v13M12 7C5 7 5 2 8 2c3 0 4 5 4 5Zm0 0c7 0 7-5 4-5-3 0-4 5-4 5Z"/></svg><span class="flex-1 min-w-0"><span class="block text-[16px] text-[var(--theme-text)]">Monetización</span><span class="block text-[13px] text-[var(--theme-muted)] mt-0.5 leading-snug">Regalos en publicaciones · Estimado</span></span><svg aria-hidden="true" class="w-5 h-5 text-[var(--theme-muted)] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg></button>
 *      <div class="ml-[60px] h-px bg-[var(--theme-border)]"></div>
 * 3) Añadir "monetization-settings-view" a la lista de
 *    closeAllSettingsSubViews() en index.html (junto a
 *    "notification-settings-view").
 */
(function (root) {
  "use strict";

  var STATES = ["unavailable", "ineligible", "eligible", "active"];
  var LEDGER_PATHS = { receipts: "postGiftReceipts", byAuthor: "postGiftReceiptsByAuthor" };
  var COUNTED_STATUS = "confirmed";

  function isTruthy(v) { return v === true || v === "true" || v === 1 || v === "1"; }
  function isSafeNonNegInt(n) { return Number.isSafeInteger(n) && n >= 0; }

  function formatCoins(n) {
    if (!isSafeNonNegInt(n)) return "—";
    return new Intl.NumberFormat("es").format(n) + (n === 1 ? " moneda" : " monedas");
  }

  /* Edad a partir de "YYYY-MM-DD" (perfil users/<uid>/birthday). Devuelve
     null si falta o no es una fecha válida. Solo informativo: la edad
     probada es la de Drex Verify, no este campo autodeclarado. */
  function ageFromBirthday(birthday, nowMs) {
    if (typeof birthday !== "string") return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday.trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2] - 1, d = +m[3];
    var born = new Date(Date.UTC(y, mo, d));
    if (born.getUTCFullYear() !== y || born.getUTCMonth() !== mo || born.getUTCDate() !== d) return null;
    var now = new Date(typeof nowMs === "number" ? nowMs : Date.now());
    var age = now.getUTCFullYear() - y;
    if (now.getUTCMonth() < mo || (now.getUTCMonth() === mo && now.getUTCDate() < d)) age--;
    return age;
  }

  /* Reparto 50/50 en monedas enteras. Con precio impar, la moneda sobrante
     es para Drex. Devuelve null si el precio no es válido. */
  function splitCoins(priceCoins) {
    if (!isSafeNonNegInt(priceCoins)) return null;
    var creator = Math.floor(priceCoins / 2);
    return { creator: creator, drex: priceCoins - creator };
  }

  /* Regla de elegibilidad v1 (ver docs/monetization-eligibility.md).
     Entrada: {signedIn, emailVerified, verified, accountBlocked}.
     accountBlocked cubre desactivada / pendiente de borrado / bloqueo
     vigente (misma lógica que drexIsUnavailableAccountData). */
  function checkEligibility(input) {
    input = input || {};
    var checks = {
      signedIn: !!input.signedIn,
      accountActive: !input.accountBlocked,
      emailVerified: !!input.emailVerified,
      identityVerified: !!input.verified
    };
    if (!checks.signedIn) return { state: "unavailable", checks: checks, reasons: ["signin"] };
    if (!checks.accountActive) return { state: "unavailable", checks: checks, reasons: ["account-blocked"] };
    var missing = [];
    if (!checks.emailVerified) missing.push("email");
    if (!checks.identityVerified) missing.push("identity");
    if (missing.length) return { state: "ineligible", checks: checks, reasons: missing };
    return { state: "eligible", checks: checks, reasons: [] };
  }

  function normalizeActivation(data) {
    if (!data || typeof data !== "object") return { active: false, activatedAt: "", deactivatedAt: "", updatedAt: "" };
    return {
      active: data.active === true,
      activatedAt: typeof data.activatedAt === "string" ? data.activatedAt : "",
      deactivatedAt: typeof data.deactivatedAt === "string" ? data.deactivatedAt : "",
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : ""
    };
  }

  /* Suma las ganancias estimadas desde los recibos del libro.
     receipts: mapa {receiptId: recibo} o array. Solo cuentan los recibos
     con status "confirmed" y authorId igual al esperado (si se pasa).
     estimated = parte del creador; pending = estimated (nada liquidado);
     available = 0 siempre (aún no retirable). */
  function sumEarnings(receipts, expectedAuthorId) {
    var list = [];
    if (Array.isArray(receipts)) list = receipts;
    else if (receipts && typeof receipts === "object") {
      list = Object.keys(receipts).map(function (k) { return receipts[k]; });
    }
    var estimated = 0, counted = 0, ignored = 0;
    list.forEach(function (r) {
      if (!r || typeof r !== "object") { ignored++; return; }
      if (r.status !== COUNTED_STATUS) { ignored++; return; }
      if (expectedAuthorId && typeof r.authorId === "string" && r.authorId !== expectedAuthorId) { ignored++; return; }
      var share = null;
      if (isSafeNonNegInt(r.creatorShareCoins)) share = r.creatorShareCoins;
      else {
        var s = splitCoins(r.priceCoins);
        if (s) share = s.creator;
      }
      if (share === null) { ignored++; return; }
      estimated += share;
      counted++;
    });
    return { estimated: estimated, pending: estimated, available: 0, counted: counted, ignored: ignored };
  }

  var pureExports = {
    STATES: STATES,
    LEDGER_PATHS: LEDGER_PATHS,
    COUNTED_STATUS: COUNTED_STATUS,
    checkEligibility: checkEligibility,
    splitCoins: splitCoins,
    sumEarnings: sumEarnings,
    formatCoins: formatCoins,
    ageFromBirthday: ageFromBirthday,
    normalizeActivation: normalizeActivation
  };

  if (typeof module === "object" && module.exports) {
    module.exports = pureExports;
    return;
  }

  /* ------------------------------ navegador ------------------------------ */

  var doc = root.document;
  function tr(value) { return typeof root.appT === "function" ? root.appT(value) : value; }
  function cloud() { return (typeof DrexCloud !== "undefined" && DrexCloud) ? DrexCloud : null; }

  function currentUser() {
    try {
      var c = cloud();
      var u = c ? c.auth().currentUser : null;
      return u && typeof u.uid === "string" ? u : null;
    } catch (_) { return null; }
  }

  function isAccountBlockedData(data) {
    if (!data) return false;
    if (data.accountStatus === "deactivated" || data.accountStatus === "pending_deletion") return true;
    var mod = data.modDeactivation;
    if (mod && mod.at && Date.now() < (mod.until || 0)) return true;
    if (data.blocked && data.blockedUntil && Date.now() < data.blockedUntil) return true;
    return false;
  }

  function refOnce(path) {
    var c = cloud();
    if (!c) return Promise.reject(new Error("no-cloud"));
    return c.database().ref(path).once("value").then(function (snap) {
      return snap ? snap.val() : null;
    });
  }

  function refSet(path, value) {
    var c = cloud();
    if (!c) return Promise.reject(new Error("no-cloud"));
    return c.database().ref(path).set(value);
  }

  /* Estado completo: elegibilidad + activación + ganancias. Nunca inventa
     cifras: si una lectura falla, error:true y las ganancias quedan en null. */
  function loadState() {
    var user = currentUser();
    if (!user) {
      return Promise.resolve({
        state: "unavailable", reasons: ["signin"],
        checks: { signedIn: false, accountActive: false, emailVerified: false, identityVerified: false },
        activation: normalizeActivation(null),
        earnings: null, earningsError: false, asOf: null, uid: ""
      });
    }
    var uid = user.uid;
    return Promise.all([
      refOnce("users/" + uid),
      refOnce("verifiedUsers/" + uid),
      refOnce("users/" + uid + "/monetization"),
      refOnce(LEDGER_PATHS.byAuthor + "/" + uid)
    ]).then(function (parts) {
      var profile = parts[0] || {};
      var verifiedIndex = parts[1] || null;
      var activation = normalizeActivation(parts[2]);
      var receipts = parts[3];
      var verified = isTruthy(profile.verified) || !!verifiedIndex;
      var elig = checkEligibility({
        signedIn: true,
        emailVerified: !!user.emailVerified,
        verified: verified,
        accountBlocked: isAccountBlockedData(profile)
      });
      var state = elig.state;
      if (state === "eligible" && activation.active) state = "active";
      var earnings = null, earningsError = false;
      try {
        earnings = sumEarnings(receipts, uid);
      } catch (_) { earningsError = true; }
      return {
        state: state, reasons: elig.reasons, checks: elig.checks,
        activation: activation, earnings: earnings, earningsError: earningsError,
        asOf: new Date(), uid: uid,
        followersCount: isSafeNonNegInt(profile.followersCount) ? profile.followersCount : null,
        age: ageFromBirthday(profile.birthday)
      };
    }).catch(function () {
      return {
        state: "unavailable", reasons: ["check-failed"], error: true,
        checks: { signedIn: true, accountActive: false, emailVerified: !!user.emailVerified, identityVerified: false },
        activation: normalizeActivation(null),
        earnings: null, earningsError: true, asOf: null, uid: uid
      };
    });
  }

  /* ------------------------- activación / desactivación ------------------------- */

  var busy = false;

  /* Activa solo si la cuenta es elegible AHORA (se vuelve a leer antes de
     escribir). Idempotente: si ya está activa, no escribe de nuevo. */
  function activate() {
    if (busy) return Promise.reject(new Error("busy"));
    busy = true;
    return loadState().then(function (st) {
      if (st.state !== "eligible") return { ok: false, state: st.state, wrote: false, view: st };
      if (st.activation.active) return { ok: true, state: "active", wrote: false, view: st };
      var now = new Date().toISOString();
      var data = {
        active: true,
        activatedAt: st.activation.activatedAt || now,
        deactivatedAt: st.activation.deactivatedAt || "",
        updatedAt: now
      };
      return refSet("users/" + st.uid + "/monetization", data).then(function () {
        return loadState().then(function (fresh) {
          return { ok: fresh.state === "active", state: fresh.state, wrote: true, view: fresh };
        });
      });
    }).finally(function () { busy = false; });
  }

  function deactivate() {
    if (busy) return Promise.reject(new Error("busy"));
    busy = true;
    return loadState().then(function (st) {
      if (!st.activation.active) return { ok: true, state: st.state, wrote: false, view: st };
      var now = new Date().toISOString();
      var data = {
        active: false,
        activatedAt: st.activation.activatedAt || "",
        deactivatedAt: now,
        updatedAt: now
      };
      return refSet("users/" + st.uid + "/monetization", data).then(function () {
        return loadState().then(function (fresh) {
          return { ok: fresh.state !== "active", state: fresh.state, wrote: true, view: fresh };
        });
      });
    }).finally(function () { busy = false; });
  }

  /* ------------------------------ vista Ajustes ------------------------------ */
  /* Solo estilos en línea o clases ya presentes en index.html (mismas que la
     vista de notificaciones). Cero emojis. Textos cortos, sin marketing. */

  var view = null, bodyEl = null, statusEl = null, panelEl = null, actionsEl = null;
  var triggerEl = null, currentView = null, phase = "status";
  var authUnsubscribe = null;

  function el(tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function btn(label, onClick, primary) {
    var b = el("button", primary
      ? "flex-1 min-h-[44px] rounded-xl bg-[var(--drex-brand)] text-white text-sm font-bold active:opacity-80 transition disabled:opacity-50"
      : "min-h-[44px] px-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text)] text-sm font-bold active:opacity-80 transition disabled:opacity-50", label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function row(label, value) {
    var r = el("div", "flex items-center justify-between gap-3");
    r.append(el("span", "text-[15px] text-[var(--theme-text)]", label));
    r.append(el("span", "text-[13px] text-[var(--theme-muted)]", value));
    return r;
  }

  function card(children) {
    var c = el("div", "rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface-muted)] p-4");
    children.forEach(function (ch) { c.append(ch); });
    return c;
  }

  function fmtDate(d) {
    if (!d) return "";
    try {
      return new Intl.DateTimeFormat("es", {
        day: "numeric", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit"
      }).format(d);
    } catch (_) { return ""; }
  }

  function reasonText(viewState) {
    if (viewState.error) return tr("No pudimos consultar tu cuenta. Inténtalo de nuevo.");
    if (viewState.state === "unavailable" && viewState.reasons.indexOf("signin") !== -1)
      return tr("Inicia sesión con tu cuenta de Drex para consultar la monetización.");
    if (viewState.state === "unavailable")
      return tr("Esta cuenta no puede usar la monetización por ahora.");
    if (viewState.state === "ineligible") {
      var missing = [];
      if (viewState.reasons.indexOf("email") !== -1) missing.push(tr("verifica tu correo"));
      if (viewState.reasons.indexOf("identity") !== -1) missing.push(tr("verifica tu identidad con Drex Verify"));
      return tr("Para activar los regalos, ") + missing.join(tr(" y ")) + ".";
    }
    if (viewState.state === "eligible")
      return tr("Tu cuenta es elegible. Activa los regalos para recibirlos en tus publicaciones.");
    return tr("Recibes regalos en tus publicaciones. Las ganancias son estimadas.");
  }

  function stateTitle(viewState) {
    if (viewState.error) return tr("No pudimos consultar tu cuenta");
    if (viewState.state === "unavailable") return tr("Monetización no disponible");
    if (viewState.state === "ineligible") return tr("Tu cuenta aún no es elegible");
    if (viewState.state === "eligible") return tr("Tu cuenta es elegible");
    return tr("Regalos activados");
  }

  function render(viewState) {
    if (!statusEl || !panelEl || !actionsEl) return;
    currentView = viewState;
    statusEl.replaceChildren();
    panelEl.replaceChildren();
    actionsEl.replaceChildren();
    statusEl.append(el("p", "text-[15px] font-bold text-[var(--theme-text)]", stateTitle(viewState)));
    statusEl.append(el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-0.5", reasonText(viewState)));

    var checks = viewState.checks || {};
    var checkCard = card([
      row(tr("Cuenta activa"), checks.accountActive ? tr("Sí") : tr("No")),
      row(tr("Correo verificado"), checks.emailVerified ? tr("Sí") : tr("Pendiente")),
      row(tr("Identidad verificada (Drex Verify)"), checks.identityVerified ? tr("Sí") : tr("Pendiente"))
    ]);
    if (viewState.followersCount !== null && viewState.followersCount !== undefined)
      checkCard.append(row(tr("Seguidores"), String(viewState.followersCount)));
    if (viewState.age !== null && viewState.age !== undefined)
      checkCard.append(row(tr("Edad según tu perfil"), String(viewState.age)));
    panelEl.append(checkCard);

    if (viewState.state === "eligible" || viewState.state === "active") {
      var e = viewState.earnings;
      var earnCard = card([
        el("p", "text-[15px] font-bold text-[var(--theme-text)]", tr("Tus ganancias")),
        el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-0.5",
          tr("Estimado en Monedas Drex. Aún no se puede retirar."))
      ]);
      if (viewState.earningsError || !e) {
        earnCard.append(el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-3",
          tr("No se pudieron leer tus ganancias. Inténtalo de nuevo.")));
      } else {
        earnCard.append(row(tr("Ganancias estimadas"), formatCoins(e.estimated)));
        earnCard.append(row(tr("Pendiente"), formatCoins(e.pending)));
        earnCard.append(row(tr("Disponible"), formatCoins(e.available) + " · " + tr("Aún no retirable")));
        earnCard.append(el("p", "text-[12px] text-[var(--theme-muted)] leading-relaxed mt-3",
          tr("Reparto por regalo: 50% para ti y 50% para Drex.")));
        if (viewState.asOf)
          earnCard.append(el("p", "text-[12px] text-[var(--theme-muted)] leading-relaxed",
            tr("Actualizado: ") + fmtDate(viewState.asOf)));
      }
      panelEl.append(earnCard);
    }

    var note = el("p", "px-4 pt-4 text-[14px] text-[var(--theme-muted)] leading-relaxed",
      tr("Las ganancias son estimadas en Monedas Drex y pueden cambiar. No son dinero real ni se pueden retirar por ahora."));
    panelEl.append(note);

    if (viewState.error) {
      actionsEl.append(btn(tr("Reintentar"), function () { refresh(); }));
    } else if (phase === "confirm-activate") {
      var confirmCard = card([
        el("p", "text-[15px] font-bold text-[var(--theme-text)]", tr("¿Activar los regalos?")),
        el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-0.5",
          tr("Si confirmas, tu cuenta podrá recibir regalos en publicaciones. El reparto es 50% para ti y 50% para Drex. No habrá cobros ni retiros."))
      ]);
      panelEl.append(confirmCard);
      var rowBtns = el("div", "flex gap-2 mt-3");
      rowBtns.append(btn(tr("Confirmar activación"), function () {
        setBusy(true);
        activate().then(function (res) {
          phase = "status";
          if (res.ok) render(res.view);
          else render(res.view);
        }).catch(function () { render(currentView); })
          .finally(function () { setBusy(false); });
      }, true));
      rowBtns.append(btn(tr("Cancelar"), function () { phase = "status"; render(currentView); }));
      actionsEl.append(rowBtns);
    } else if (phase === "confirm-deactivate") {
      var offCard = card([
        el("p", "text-[15px] font-bold text-[var(--theme-text)]", tr("¿Desactivar los regalos?")),
        el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-0.5",
          tr("Dejarás de recibir regalos en tus publicaciones. Tus ganancias estimadas se conservan."))
      ]);
      panelEl.append(offCard);
      var rowOff = el("div", "flex gap-2 mt-3");
      rowOff.append(btn(tr("Desactivar"), function () {
        setBusy(true);
        deactivate().then(function (res) { phase = "status"; render(res.view); })
          .catch(function () { render(currentView); })
          .finally(function () { setBusy(false); });
      }, true));
      rowOff.append(btn(tr("Cancelar"), function () { phase = "status"; render(currentView); }));
      actionsEl.append(rowOff);
    } else if (viewState.state === "eligible") {
      actionsEl.append(btn(tr("Activar monetización"), function () {
        phase = "confirm-activate";
        render(currentView);
      }, true));
    } else if (viewState.state === "active") {
      var rowAct = el("div", "flex gap-2 mt-3");
      rowAct.append(btn(tr("Actualizar"), function () { refresh(); }));
      rowAct.append(btn(tr("Desactivar"), function () { phase = "confirm-deactivate"; render(currentView); }));
      actionsEl.append(rowAct);
    }
  }

  function setBusy(on) {
    if (!actionsEl) return;
    actionsEl.querySelectorAll("button").forEach(function (b) { b.disabled = on; });
  }

  function refresh() {
    phase = "status";
    if (statusEl) {
      statusEl.replaceChildren();
      statusEl.append(el("p", "text-[15px] font-bold text-[var(--theme-text)]", tr("Revisando tu cuenta")));
      statusEl.append(el("p", "text-[13px] text-[var(--theme-muted)] leading-relaxed mt-0.5",
        tr("Consultando los requisitos de monetización.")));
    }
    return loadState().then(function (st) { if (view && !view.classList.contains("hidden")) render(st); return st; });
  }

  function buildView() {
    view = el("div", "fixed inset-0 bg-[var(--theme-surface)] z-[120] hidden flex flex-col");
    view.id = "monetization-settings-view";
    var head = el("div", "flex items-center justify-between p-4 border-b border-[var(--theme-border)] bg-[var(--theme-surface)]");
    head.style.paddingTop = "max(1rem, env(safe-area-inset-top))";
    var back = el("button", "tap44 text-[var(--theme-icon)] p-1");
    back.type = "button";
    back.setAttribute("aria-label", tr("Volver"));
    back.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" class="h-7 w-7" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M15.75 19.5L8.25 12l7.5-7.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    back.addEventListener("click", closeMonetizationSettings);
    var title = el("h2", "text-xl font-black text-[var(--theme-text)] absolute left-1/2 -translate-x-1/2", tr("Monetización"));
    head.append(back, title, el("div", "w-9"));
    var body = el("div", "flex-1 overflow-y-auto bg-[var(--theme-surface)] pb-8");
    var intro = el("p", "px-4 pt-4 text-[14px] text-[var(--theme-muted)] leading-relaxed",
      tr("Recibe regalos en tus publicaciones. El reparto es 50% para ti y 50% para Drex."));
    statusEl = el("div", "px-4 pt-4");
    panelEl = el("div", "px-4 pt-4");
    actionsEl = el("div", "px-4 pt-4");
    body.append(intro, statusEl, panelEl, actionsEl);
    view.append(head, body);
    doc.body.appendChild(view);
    return view;
  }

  function openMonetizationSettings(source) {
    if (!view) buildView();
    if (typeof root.closeAllSettingsSubViews === "function") {
      try { root.closeAllSettingsSubViews(); } catch (_) {}
    }
    triggerEl = source || doc.activeElement;
    view.classList.remove("hidden");
    view.style.display = "flex";
    phase = "status";
    refresh();
    try {
      var c = cloud();
      var auth = c ? c.auth() : null;
      if (auth && typeof auth.onAuthStateChanged === "function" && !authUnsubscribe) {
        authUnsubscribe = auth.onAuthStateChanged(function () {
          if (view && !view.classList.contains("hidden")) refresh();
        });
      }
    } catch (_) {}
  }

  function closeMonetizationSettings() {
    if (!view) return;
    view.classList.add("hidden");
    view.style.display = "none";
    if (typeof authUnsubscribe === "function") { try { authUnsubscribe(); } catch (_) {} }
    authUnsubscribe = null;
    currentView = null;
    if (triggerEl && triggerEl.focus) { try { triggerEl.focus(); } catch (_) {} }
    triggerEl = null;
  }

  root.DrexMonetization = Object.assign({}, pureExports, {
    getState: loadState,
    activate: activate,
    deactivate: deactivate,
    refresh: refresh,
    renderMonetizationSettings: render,
    open: openMonetizationSettings,
    close: closeMonetizationSettings
  });
  root.openMonetizationSettings = openMonetizationSettings;
  root.closeMonetizationSettings = closeMonetizationSettings;
})(typeof window !== "undefined" ? window : globalThis);
