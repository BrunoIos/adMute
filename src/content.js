(() => {
  "use strict";
  const api = globalThis.AdMute;
  if (api.running) return;
  api.running = true;
  const detector = new api.Detector();
  const gate = new api.BreakGate();
  const cover = new api.AdCover();
  const playback = new api.PauseKeeper();
  let settings = { ...api.DEFAULTS };
  let ready = false;
  let stopped = false;
  let suspended = false;
  let timer;
  let scheduled;
  let override = false;
  let wasAd = false;
  let previousKey = "";
  let state = "waiting";
  let evidence = null;
  let error = null;
  let videoCount = 0;
  let breaks = 0;
  let mutedMs = 0;
  let mutedSince = null;
  const events = [];
  const observers = new Map();
  const guard = new api.AudioGuard(() => {
    override = true;
    guard.releaseAll();
    evaluate();
  });

  function accountTime(now) {
    if (guard.ownedCount > 0) {
      if (mutedSince === null) mutedSince = now;
    } else if (mutedSince !== null) {
      mutedMs += now - mutedSince;
      mutedSince = null;
    }
  }

  function snapshot(diagnostic = false) {
    const result = {
      state, evidence, error, videoCount, breaks,
      mutedMs: Math.round(mutedMs + (mutedSince === null ? 0 : performance.now() - mutedSince)),
      mutedVideos: guard.ownedCount,
      coveredVideos: cover.count,
      coverImageMissing: cover.imageError,
      playback: playback.snapshot(),
      adActive: gate.active,
      settings: { ...settings },
      events: events.slice(-30)
    };
    if (diagnostic) result.candidates = detector.diagnostics();
    return result;
  }

  function report() {
    const key = JSON.stringify([state, videoCount, evidence?.source, error, settings]);
    if (key === previousKey) return;
    previousKey = key;
    events.push({ at: new Date().toISOString(), state, signal: evidence?.source || null });
    if (events.length > 60) events.shift();
    try {
      chrome.runtime.sendMessage({ type: "ADMUTE_REPORT", status: snapshot() }).catch(() => {
        if (!chrome.runtime?.id) shutdown();
      });
    } catch { shutdown(); }
  }

  function schedule() {
    if (scheduled || stopped || suspended) return;
    scheduled = setTimeout(() => { scheduled = null; evaluate(); }, 60);
  }

  function observeRoots() {
    for (const [root, observer] of observers) {
      if (root !== document && !root.host?.isConnected) { observer.disconnect(); observers.delete(root); }
    }
    for (const root of detector.roots) {
      if (observers.has(root)) continue;
      const observer = new MutationObserver(schedule);
      observer.observe(root, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "aria-label", "data-ad-state", "data-ad-status", "data-ad-playing", "data-testid"]
      });
      observers.set(root, observer);
    }
  }

  function evaluate() {
    if (!ready || stopped || suspended) return;
    try {
      if (!chrome.runtime?.id) { shutdown(); return; }
      const now = performance.now();
      if (!settings.enabled) {
        guard.releaseAll(); cover.clear(); playback.detach(); gate.reset(); override = false; wasAd = false;
        evidence = null; error = null; state = "disabled";
        accountTime(now); report(); return;
      }
      const scan = detector.scan(settings.customSelector, now);
      observeRoots();
      videoCount = scan.videos.length;
      error = scan.error;
      const detected = scan.detections.length > 0;
      const active = gate.update(detected, now, videoCount > 0);
      playback.sync(scan.videos, settings.enabled && settings.protectPause, active);
      if (active && !wasAd) { breaks++; override = false; }
      if (!active) override = false;
      wasAd = active;
      if (detected) evidence = scan.detections[0].evidence;
      else if (!active) evidence = null;

      if (!active || settings.observeOnly || override || error) { guard.releaseAll(); cover.clear(); }
      else {
        // Keep existing targets only during the short gap between two ad indicators.
        const targets = detected ? scan.detections.map(item => item.video)
          : [...guard.records.keys()].filter(video => scan.videos.includes(video));
        guard.sync(targets);
        cover.sync(targets);
      }
      accountTime(now);
      state = error ? "error" : !videoCount ? "waiting" : !active ? "watching"
        : settings.observeOnly ? "observing" : override ? "released"
          : guard.ownedCount ? "muted" : "already-muted";
      report();
    } catch {
      guard.releaseAll(); cover.clear(); playback.detach(); gate.reset(); accountTime(performance.now());
      state = "error"; error = "Não foi possível analisar este player. O áudio foi liberado.";
      report();
    }
  }

  function suspend() {
    suspended = true;
    clearInterval(timer); clearTimeout(scheduled); scheduled = null;
    for (const observer of observers.values()) observer.disconnect();
    observers.clear();
    guard.releaseAll(); cover.clear(); playback.detach(); gate.reset(); wasAd = false; override = false;
    accountTime(performance.now());
    try {
      if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: "ADMUTE_FRAME_GONE" }).catch(() => {});
    } catch { /* No worker remains after the extension is disabled. */ }
  }

  function resume() {
    if (stopped) return;
    suspended = false;
    clearInterval(timer);
    timer = setInterval(evaluate, 750);
    previousKey = "";
    evaluate();
  }

  function shutdown() {
    if (stopped) return;
    stopped = true;
    suspend();
    document.removeEventListener("visibilitychange", schedule);
    document.removeEventListener("fullscreenchange", schedule);
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", resume);
    try {
      chrome.storage.onChanged.removeListener(onSettings);
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch { /* The extension may have been reloaded or disabled. */ }
  }

  function onSettings(changes, area) {
    if (area !== "local" || !changes.settings) return;
    settings = api.settingsFrom(changes.settings.newValue);
    evaluate();
  }

  function onMessage(message, sender, sendResponse) {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "ADMUTE_PLAYBACK") {
      evaluate();
      playback.command(message.action).then(() => sendResponse({ ok: true, playback: playback.snapshot() }))
        .catch(error => sendResponse({ ok: false, error: error.message, playback: playback.snapshot() }));
      return true;
    }
    if (message.type === "ADMUTE_STATUS") { evaluate(); sendResponse(snapshot(Boolean(message.diagnostic))); }
    if (message.type === "ADMUTE_RELEASE") {
      override = gate.active;
      guard.releaseAll(); evaluate(); sendResponse(snapshot());
    }
  }

  chrome.storage.onChanged.addListener(onSettings);
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("fullscreenchange", schedule);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  chrome.storage.local.get("settings").then(result => {
    settings = api.settingsFrom(result.settings);
    ready = true; resume();
  }).catch(shutdown);
})();
