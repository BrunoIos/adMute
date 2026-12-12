(() => {
  "use strict";
  const api = globalThis.AdMute = globalThis.AdMute || {};
  const DEFAULTS = Object.freeze({ enabled: true, observeOnly: false, customSelector: "", protectPause: true });

  function normalize(text) {
    return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ").trim().toLowerCase();
  }

  function adText(text) {
    const value = normalize(text);
    if (!value || value.length > 160) return null;
    const prefix = /^(?:anuncios?|publicidade|propaganda|advertisements?|ads?|comerciais|comercial|commercials?)\b/.exec(value);
    if (!prefix) return null;
    const tail = value.slice(prefix[0].length);
    // Only short player labels, never prose such as "anúncio do novo filme".
    const rest = tail.replace(/(\d)\s*(?:s|seg|secs?|seconds?|segundos?|mins?|minutes?|minutos?)(?=\W|$)/g, "$1")
      .replace(/\b(?:de|of|em|in|remaining|restantes?|segundos?|seconds?|secs?|s|minutos?|minutes?|mins?|termina|ends|restam)\b/g, "")
      .replace(/[\d\s:().,\/|·•\-–—]/g, "");
    if (rest) return null;
    return { text: value, hasCounter: /\d/.test(tail) };
  }

  function countdown(text) {
    return /^(?:\d{1,2}:\d{2}(?::\d{2})?|\d{1,3}\s*(?:s|segundos?|seconds?)|\d{1,2}\s*(?:de|of|\/)\s*\d{1,2})(?:\s*(?:restantes?|remaining))?$/.test(normalize(text));
  }

  function settingsFrom(value) {
    return {
      enabled: typeof value?.enabled === "boolean" ? value.enabled : DEFAULTS.enabled,
      observeOnly: typeof value?.observeOnly === "boolean" ? value.observeOnly : DEFAULTS.observeOnly,
      protectPause: typeof value?.protectPause === "boolean" ? value.protectPause : DEFAULTS.protectPause,
      customSelector: typeof value?.customSelector === "string" ? value.customSelector.trim().slice(0, 240) : ""
    };
  }

  class BreakGate {
    constructor(graceMs = 1200) { this.graceMs = graceMs; this.reset(); }
    reset() { this.active = false; this.lastSeen = -Infinity; }
    update(detected, now, hasVideo = true) {
      if (!hasVideo) { this.reset(); return false; }
      if (detected) { this.active = true; this.lastSeen = now; }
      else if (now - this.lastSeen >= this.graceMs) this.active = false;
      return this.active;
    }
  }

  class AudioGuard {
    constructor(onExternalUnmute = () => {}) {
      this.records = new Map();
      this.onExternalUnmute = onExternalUnmute;
    }
    sync(videos) {
      const targets = new Set(videos);
      for (const video of this.records.keys()) if (!targets.has(video)) this.release(video);
      for (const video of targets) {
        if (this.records.has(video)) continue;
        const record = { originalMuted: video.muted, owned: !video.muted, listener: null };
        record.listener = () => {
          // Both the user and the player can unmute. Never fight either one.
          if (this.records.has(video) && !video.muted) this.onExternalUnmute();
        };
        this.records.set(video, record);
        video.addEventListener("volumechange", record.listener);
        if (record.owned) video.muted = true;
      }
    }
    release(video) {
      const record = this.records.get(video);
      if (!record) return;
      this.records.delete(video);
      video.removeEventListener("volumechange", record.listener);
      if (record.owned && video.muted) video.muted = record.originalMuted;
    }
    releaseAll() { for (const video of [...this.records.keys()]) this.release(video); }
    get ownedCount() { return [...this.records.values()].filter(record => record.owned).length; }
  }

  Object.assign(api, { DEFAULTS, normalize, adText, countdown, settingsFrom, BreakGate, AudioGuard });
})();
