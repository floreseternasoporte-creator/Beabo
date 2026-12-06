(function () {
  "use strict";

  var LANGUAGES = ["es", "pt", "zh", "fr", "en"];
  var LANG_NAMES = { es: "Español", pt: "Português", zh: "中文", fr: "Français", en: "English" };
  var STORAGE_KEY = "drex_dubbing_languages_v1";
  var selectedLanguages = LANGUAGES.slice();
  var modalNoteRef = null;
  var modalNoteId = null;
  var currentModalNote = null;
  var modalOriginalMuted = false;
  var dubbingAudio = null;
  var audioListeners = null;
  var playerListeners = null;
  var modalSelection = null;
  var modalStatus = null;
  var trackGeneration = 0;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function t(es, en) { return language() === "es" ? es : en; }
  function language() {
    var value = "";
    try {
      value = String(window.drexCurrentLanguage || window.currentLanguage || window.DrexI18n && (window.DrexI18n.language || window.DrexI18n.lang) || document.documentElement.lang || "").toLowerCase();
      if (!value) value = String(localStorage.getItem("drex_language") || localStorage.getItem("language") || localStorage.getItem("lang") || "").toLowerCase();
    } catch (_) {}
    if (value.indexOf("es") === 0) return "es";
    return "en";
  }

  function readSelected() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw !== null) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) selectedLanguages = LANGUAGES.filter(function (code) { return parsed.indexOf(code) !== -1; });
      }
    } catch (_) {}
  }
  readSelected();

  function selected() { return selectedLanguages.slice(); }
  function persistSelected() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(selectedLanguages)); } catch (_) {}
  }
  function createMetadata(existing) {
    var old = existing && typeof existing === "object" ? existing : {};
    var langs = Array.isArray(old.languages) ? LANGUAGES.filter(function (code) { return old.languages.indexOf(code) !== -1; }) : selected();
    return {
      status: typeof old.status === "string" && old.status ? old.status : "queued",
      languages: langs,
      tracks: old.tracks && typeof old.tracks === "object" ? old.tracks : {},
      requestedAt: Number(old.requestedAt) || Date.now()
    };
  }
  function ensureMetadata(existing) { return createMetadata(existing); }

  function statusText(status) {
    var map = {
      queued: ["En cola", "Queued"],
      processing: ["Procesando", "Processing"],
      preparing: ["Preparando", "Preparing"],
      transcribing: ["Transcribiendo", "Transcribing"],
      generating: ["Generando audio", "Generating audio"],
      publishing: ["Publicando pistas", "Publishing tracks"],
      ready: ["Listo", "Ready"],
      completed: ["Listo", "Ready"],
      partial: ["Listo parcialmente", "Partially ready"],
      failed: ["Error", "Failed"],
      not_configured: ["No configurado", "Not configured"]
    };
    var key = String(status || "queued").toLowerCase();
    return (map[key] || [key, key])[language() === "es" ? 0 : 1];
  }
  function badgeHtml(note) {
    var dubbing = note && note.video && note.video.dubbing;
    if (!dubbing) return "";
    var noteId = String(note.id || "");
    return '<span class="drex-dubbing-badge" data-drex-dubbing-badge="' + esc(noteId) + '">' +
      '<span aria-hidden="true">◉</span> ' + esc(t("Doblaje: ", "Dubbing: ")) + esc(statusText(dubbing.status)) + "</span>";
  }
  function refreshBadges(noteId, status) {
    try {
      document.querySelectorAll("[data-drex-dubbing-badge]").forEach(function (el) {
        if (el.getAttribute("data-drex-dubbing-badge") !== String(noteId)) return;
        el.innerHTML = '<span aria-hidden="true">◉</span> ' + esc(t("Doblaje: ", "Dubbing: ")) + esc(statusText(status));
      });
    } catch (_) {}
  }

  function apiUrl() { return String(window.DREX_DUBBING_API_URL || "").trim(); }
  function getToken() {
    try {
      if (window.DrexCloud && DrexCloud.auth && DrexCloud.auth().getAccessToken) return DrexCloud.auth().getAccessToken();
    } catch (_) {}
    return Promise.resolve(null);
  }
  function requestApi(body) {
    var url = apiUrl();
    if (!url) return Promise.reject(Object.assign(new Error("not_configured"), { code: "not_configured" }));
    return getToken().then(function (token) {
      if (!token) throw new Error("auth_required");
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify(body)
      });
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (_) {}
        if (!response.ok) throw Object.assign(new Error(data.message || "request_failed"), { code: "http_" + response.status });
        return data;
      });
    });
  }
  function writeStatus(noteId, status) {
    // The backend owns the complete opaque DynamoDB dubbing document.
    // Never write a child status leaf here: DrexCloud would replace that document.
    refreshBadges(noteId, status);
    return Promise.resolve();
  }
  function onPublished(noteId, note) {
    if (!noteId || !note || !note.video) return Promise.resolve();
    note.video.dubbing = ensureMetadata(note.video.dubbing);
    var meta = note.video.dubbing;
    if (!apiUrl()) {
      meta.status = "not_configured";
      return writeStatus(noteId, "not_configured").catch(function () {}).then(function () {
        showInfo(t("Doblaje no configurado; el video se publicó normalmente.", "Dubbing is not configured; the video was published normally."));
      });
    }
    return requestApi({ action: "request", noteId: String(noteId), languages: meta.languages.slice() }).then(function (result) {
      var status = String(result && result.status || "queued").toLowerCase();
      if (["queued", "processing", "partial", "ready", "failed"].indexOf(status) < 0) status = "queued";
      meta.status = status;
      return writeStatus(noteId, status).catch(function () {}).then(function () {
        if (result && result.alreadyActive) showInfo(t("El doblaje ya estaba en proceso.", "Dubbing was already in progress."));
      });
    }).catch(function (error) {
      var failedStatus = error && error.code === "not_configured" ? "not_configured" : "failed";
      meta.status = failedStatus;
      return writeStatus(noteId, failedStatus).catch(function () {}).then(function () {
        showInfo(failedStatus === "not_configured" ? t("Doblaje no configurado; el video se publicó normalmente.", "Dubbing is not configured; the video was published normally.") : t("No se pudo solicitar el doblaje; el video se publicó normalmente.", "Could not request dubbing; the video was published normally."));
      });
    });
  }
  function showInfo(message) {
    try { if (typeof window.showMiniToast === "function") window.showMiniToast(message); } catch (_) {}
  }

  function ensureComposerControls() {
    var section = document.getElementById("video-preview-fullscreen");
    var video = document.getElementById("video-preview-player");
    if (!section || !video) return;
    var root = document.getElementById("drex-dubbing-composer");
    if (!root) {
      root = document.createElement("fieldset");
      root.id = "drex-dubbing-composer";
      root.className = "drex-dubbing-composer";
      root.innerHTML = '<legend>' + esc(t("Idiomas del doblaje", "Dubbing languages")) + '</legend><div class="drex-dubbing-checks"></div>';
      var checks = root.querySelector(".drex-dubbing-checks");
      LANGUAGES.forEach(function (code) {
        var label = document.createElement("label");
        label.className = "drex-dubbing-check";
        label.innerHTML = '<input type="checkbox" value="' + code + '" checked><span>' + esc(LANG_NAMES[code]) + '</span>';
        var input = label.querySelector("input");
        input.checked = selectedLanguages.indexOf(code) !== -1;
        input.addEventListener("change", function () {
          if (input.checked && selectedLanguages.indexOf(code) < 0) selectedLanguages.push(code);
          if (!input.checked) selectedLanguages = selectedLanguages.filter(function (item) { return item !== code; });
          selectedLanguages = LANGUAGES.filter(function (item) { return selectedLanguages.indexOf(item) >= 0; });
          persistSelected();
        });
        checks.appendChild(label);
      });
      video.insertAdjacentElement("afterend", root);
    }
    var legend = root.querySelector("legend");
    var legendText = t("Idiomas del doblaje", "Dubbing languages");
    if (legend && legend.textContent !== legendText) legend.textContent = legendText;
    root.querySelectorAll('input[type="checkbox"]').forEach(function (input) { input.checked = selectedLanguages.indexOf(input.value) >= 0; });
    var hasVideo = !section.classList.contains("hidden") && !!(video.currentSrc || video.getAttribute("src"));
    root.hidden = !hasVideo;
  }

  function ensureModalControls() {
    var modal = document.getElementById("video-modal");
    var topbar = document.getElementById("video-modal-topbar");
    if (!modal || !topbar) return;
    var controls = document.getElementById("drex-dubbing-modal-controls");
    if (controls) return;
    controls = document.createElement("div");
    controls.id = "drex-dubbing-modal-controls";
    controls.className = "drex-dubbing-modal-controls";
    controls.innerHTML = '<label for="drex-dubbing-track">' + esc(t("Audio", "Audio")) + '</label><select id="drex-dubbing-track"><option value="original">' + esc(t("Original", "Original")) + '</option></select><span id="drex-dubbing-modal-status" role="status"></span>';
    topbar.insertAdjacentElement("afterend", controls);
    modalSelection = document.getElementById("drex-dubbing-track");
    modalStatus = document.getElementById("drex-dubbing-modal-status");
    modalSelection.addEventListener("change", function () {
      var value = modalSelection.value;
      if (value === "original") { useOriginal(); if (currentModalNote) refreshModalTracks(currentModalNote); return; }
      playTrack(value);
    });
  }
  function setModalMessage(message) { if (modalStatus) modalStatus.textContent = message || ""; }
  function ready(track) {
    if (typeof track === "string") return /^(ready|completed|succeeded)$/i.test(track);
    return !!(track && /^(ready|completed|succeeded)$/i.test(String(track.status || "")));
  }
  function trackStatus(track, overall) {
    return typeof track === "string" ? track.toLowerCase() : String(track && track.status || overall || "queued").toLowerCase();
  }
  function refreshModalTracks(note) {
    ensureModalControls();
    if (!modalSelection || !note || !note.video) return;
    var meta = ensureMetadata(note.video.dubbing);
    var tracks = meta.tracks || {};
    var allowed = Array.isArray(meta.languages) ? meta.languages : [];
    var current = modalSelection.value || "original";
    modalSelection.innerHTML = '<option value="original">' + esc(t("Original", "Original")) + '</option>';
    var statuses = [];
    allowed.forEach(function (code) {
      if (LANGUAGES.indexOf(code) < 0) return;
      var item = tracks[code];
      var state = trackStatus(item, meta.status);
      var label = LANG_NAMES[code] || code;
      if (ready(item)) {
        var option = document.createElement("option");
        option.value = code;
        option.textContent = label;
        modalSelection.appendChild(option);
      } else {
        var pending = document.createElement("option");
        pending.value = "pending:" + code;
        pending.disabled = true;
        pending.textContent = label + " — " + statusText(state);
        modalSelection.appendChild(pending);
        statuses.push(label + ": " + statusText(state));
      }
    });
    if (current !== "original" && current.indexOf("pending:") !== 0 && Array.prototype.some.call(modalSelection.options, function (option) { return option.value === current; })) modalSelection.value = current;
    else {
      modalSelection.value = "original";
      if (current !== "original") useOriginal();
    }
    var overall = String(meta.status || "queued").toLowerCase();
    if (statuses.length) setModalMessage(statuses.join(" · "));
    else if (overall === "not_configured" || overall === "failed") setModalMessage(statusText(overall));
    else if (allowed.length && Object.keys(tracks).length === 0) setModalMessage(t("Doblajes pendientes", "Dubs pending"));
    else setModalMessage("");
  }
  function getPlayer() { return document.getElementById("video-modal-player"); }
  function removeSyncListeners() {
    var player = getPlayer();
    if (player && playerListeners) Object.keys(playerListeners).forEach(function (name) { player.removeEventListener(name, playerListeners[name]); });
    if (dubbingAudio && audioListeners) Object.keys(audioListeners).forEach(function (name) { dubbingAudio.removeEventListener(name, audioListeners[name]); });
    playerListeners = null;
    audioListeners = null;
  }
  function clearAudio() {
    removeSyncListeners();
    if (dubbingAudio) {
      try { dubbingAudio.pause(); } catch (_) {}
      try { dubbingAudio.removeAttribute("src"); dubbingAudio.load(); } catch (_) {}
      try { dubbingAudio.remove(); } catch (_) {}
    }
    dubbingAudio = null;
  }
  function syncAudioTime() {
    var player = getPlayer();
    if (!player || !dubbingAudio || !isFinite(player.currentTime)) return;
    if (Math.abs((dubbingAudio.currentTime || 0) - player.currentTime) > 0.35) {
      try { dubbingAudio.currentTime = player.currentTime; } catch (_) {}
    }
  }
  function updateMuteIcons(player) {
    if (!player) return;
    var volume = document.getElementById("video-modal-icon-vol");
    var muted = document.getElementById("video-modal-icon-mute");
    if (volume) volume.classList.toggle("hidden", !!player.muted);
    if (muted) muted.classList.toggle("hidden", !player.muted);
  }
  function useOriginal() {
    clearAudio();
    var player = getPlayer();
    if (player) { player.muted = modalOriginalMuted; updateMuteIcons(player); }
    if (modalSelection) modalSelection.value = "original";
  }
  function connectAudio(url) {
    var player = getPlayer();
    if (!player) return;
    clearAudio();
    var audio = document.createElement("audio");
    audio.preload = "auto";
    audio.setAttribute("aria-hidden", "true");
    audio.style.display = "none";
    audio.src = url;
    (document.getElementById("video-modal") || document.body).appendChild(audio);
    dubbingAudio = audio;
    player.muted = true;
    updateMuteIcons(player);
    var sync = function () { syncAudioTime(); };
    playerListeners = {
      play: function () { syncAudioTime(); if (dubbingAudio) dubbingAudio.play().catch(function () {}); },
      pause: function () { if (dubbingAudio) dubbingAudio.pause(); },
      seeking: sync,
      seeked: sync,
      timeupdate: sync,
      ratechange: function () { if (dubbingAudio) dubbingAudio.playbackRate = player.playbackRate || 1; },
      ended: function () { if (dubbingAudio) dubbingAudio.pause(); }
    };
    Object.keys(playerListeners).forEach(function (name) { player.addEventListener(name, playerListeners[name]); });
    audioListeners = { loadedmetadata: sync };
    Object.keys(audioListeners).forEach(function (name) { audio.addEventListener(name, audioListeners[name]); });
    audio.playbackRate = player.playbackRate || 1;
    audio.addEventListener("canplay", function () {
      if (!player.paused) { syncAudioTime(); audio.play().catch(function () {}); }
    }, { once: true });
    audio.load();
    setModalMessage(t("Reproduciendo doblaje", "Playing dubbed audio"));
    if (!player.paused) audio.play().catch(function () {});
  }
  function playTrack(code) {
    var id = modalNoteId;
    if (!id) return;
    var generation = ++trackGeneration;
    requestApi({ action: "track-url", noteId: String(id), language: code }).then(function (result) {
      if (generation !== trackGeneration || id !== modalNoteId) return;
      var url = String(result && result.url || "");
      if (!/^https?:\/\//i.test(url)) throw new Error("invalid_track_url");
      connectAudio(url);
    }).catch(function () {
      if (generation !== trackGeneration || id !== modalNoteId) return;
      useOriginal();
      setModalMessage(t("No se pudo cargar esta pista.", "Could not load this track."));
      showInfo(t("No se pudo cargar la pista de doblaje.", "Could not load the dubbed track."));
    });
  }
  function openModal(noteId, originalOpen) {
    modalNoteId = String(noteId || "");
    currentModalNote = null;
    clearAudio();
    ensureModalControls();
    var player = getPlayer();
    if (player) modalOriginalMuted = !!player.muted;
    if (modalSelection) modalSelection.value = "original";
    setModalMessage(t("Cargando pistas…", "Loading tracks…"));
    if (modalNoteRef) { try { modalNoteRef.off("value", modalValueHandler); } catch (_) {} }
    modalNoteRef = null;
    if (typeof originalOpen === "function") originalOpen(noteId);
    if (!modalNoteId) return;
    try {
      modalNoteRef = DrexCloud.database().ref("communityNotes/" + modalNoteId);
      modalNoteRef.on("value", modalValueHandler, function () { setModalMessage(t("No se pudo cargar el estado del doblaje.", "Could not load dubbing status.")); });
    } catch (_) { setModalMessage(t("No se pudo cargar el estado del doblaje.", "Could not load dubbing status.")); }
  }
  function modalValueHandler(snapshot) {
    if (!modalNoteId || !snapshot) return;
    var note = snapshot.val() || {};
    currentModalNote = note;
    refreshModalTracks(note);
  }
  function closeModal(originalClose) {
    trackGeneration++;
    useOriginal();
    if (modalNoteRef) { try { modalNoteRef.off("value", modalValueHandler); } catch (_) {} }
    modalNoteRef = null;
    modalNoteId = null;
    currentModalNote = null;
    setModalMessage("");
    if (typeof originalClose === "function") originalClose();
  }

  function install() {
    ensureComposerControls();
    var section = document.getElementById("video-preview-fullscreen");
    if (section && typeof MutationObserver === "function") {
      new MutationObserver(ensureComposerControls).observe(section, { attributes: true, attributeFilter: ["class"] });
    }
    var player = document.getElementById("video-preview-player");
    if (player && typeof MutationObserver === "function") new MutationObserver(ensureComposerControls).observe(player, { attributes: true, attributeFilter: ["src"] });

    if (typeof window.openVideoModal === "function" && !window.openVideoModal.__drexDubbingWrapped) {
      var originalOpen = window.openVideoModal;
      var wrappedOpen = function (noteId) { return openModal(noteId, originalOpen); };
      wrappedOpen.__drexDubbingWrapped = true;
      window.openVideoModal = wrappedOpen;
    }
    if (typeof window.closeVideoModal === "function" && !window.closeVideoModal.__drexDubbingWrapped) {
      var originalClose = window.closeVideoModal;
      var wrappedClose = function () { return closeModal(originalClose); };
      wrappedClose.__drexDubbingWrapped = true;
      window.closeVideoModal = wrappedClose;
    }
  }

  var style = document.createElement("style");
  style.textContent = '.drex-dubbing-composer{margin:10px 0 0;padding:10px 12px;border:1px solid #dce1e5;border-radius:14px;background:#fff;color:#1c2b4a}.drex-dubbing-composer legend{padding:0 5px;font-size:13px;font-weight:700}.drex-dubbing-checks{display:flex;flex-wrap:wrap;gap:8px 14px}.drex-dubbing-check{display:inline-flex;align-items:center;gap:5px;font-size:12px}.drex-dubbing-check input{accent-color:#2f33b8}.drex-dubbing-badge{position:absolute;top:9px;left:9px;z-index:2;padding:5px 8px;border-radius:999px;background:rgba(12,18,32,.78);color:#fff;font-size:11px;font-weight:700;pointer-events:none}.drex-dubbing-modal-controls{position:absolute;z-index:25;top:calc(env(safe-area-inset-top,0px) + 68px);left:12px;right:12px;display:flex;align-items:center;gap:8px;max-width:620px;margin:auto;padding:8px 10px;border-radius:12px;background:rgba(12,18,32,.78);color:#fff;font-size:12px;pointer-events:auto}.drex-dubbing-modal-controls select{min-width:110px;max-width:48%;padding:5px 8px;border-radius:8px;background:#fff;color:#182239;font-size:13px}.drex-dubbing-modal-controls span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.92}';
  (document.head || document.documentElement).appendChild(style);

  window.DrexDubbing = {
    languages: LANGUAGES.slice(),
    selectedLanguages: selected,
    createMetadata: function () { return createMetadata(null); },
    ensureMetadata: ensureMetadata,
    badgeHtml: badgeHtml,
    onPublished: onPublished
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
  else install();
})();
