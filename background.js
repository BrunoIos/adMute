"use strict";
importScripts("src/core.js");
const { settingsFrom } = globalThis.AdMute;
const queues = new Map();
const tabKey = id => `tab:${id}`;

function enqueue(tabId, task) {
  const next = (queues.get(tabId) || Promise.resolve()).catch(() => {}).then(task);
  queues.set(tabId, next);
  next.finally(() => { if (queues.get(tabId) === next) queues.delete(tabId); }).catch(() => {});
  return next;
}

function allowed(url) {
  try { const parsed = new URL(url); return parsed.protocol === "https:" && (parsed.hostname === "paramountplus.com" || parsed.hostname.endsWith(".paramountplus.com")); }
  catch { return false; }
}

async function paintBadge(tabId, frames) {
  const values = Object.values(frames);
  const active = values.some(item => item.state === "muted");
  const observing = values.some(item => item.state === "observing");
  const error = values.some(item => item.state === "error");
  const text = active ? "MUDO" : observing ? "OBS" : error ? "!" : "";
  await Promise.allSettled([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: error ? "#D55A42" : observing ? "#B78D40" : "#187F72" }),
    chrome.action.setTitle({ tabId, title: active ? "AdMute · anúncio silenciado" : "AdMute para Paramount+" })
  ]);
}

async function readFrames(tabId) {
  const saved = await chrome.storage.session.get(tabKey(tabId));
  return saved[tabKey(tabId)] || {};
}

async function collect(tabId, diagnostic = false, command = "ADMUTE_STATUS") {
  if (!Number.isInteger(tabId)) throw new Error("Aba inválida.");
  await queues.get(tabId)?.catch(() => {});
  const frames = await readFrames(tabId);
  const ids = [...new Set([0, ...Object.keys(frames).map(Number)])];
  const results = await Promise.allSettled(ids.map(async frameId => {
    const status = await chrome.tabs.sendMessage(tabId, { type: command, diagnostic }, { frameId });
    if (!status?.state) throw new Error("Player indisponível.");
    return { frameId, ...status };
  }));
  const live = results.filter(result => result.status === "fulfilled").map(result => result.value);
  await enqueue(tabId, async () => {
    const current = await readFrames(tabId);
    for (const frameId of Object.keys(frames)) {
      // A new document can report while a previous document's query is in flight.
      if (current[frameId]?.documentId !== frames[frameId].documentId) continue;
      const status = live.find(frame => frame.frameId === Number(frameId));
      if (status) current[frameId].state = status.state;
      else delete current[frameId];
    }
    await chrome.storage.session.set({ [tabKey(tabId)]: current });
    await paintBadge(tabId, current);
  });
  return live;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get("settings").then(result => chrome.storage.local.set({ settings: settingsFrom(result.settings) }));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === "ADMUTE_FRAME_GONE" && sender.tab && (allowed(sender.url) || allowed(sender.origin))) {
    const tabId = sender.tab.id;
    enqueue(tabId, async () => {
      const frames = await readFrames(tabId);
      if (frames[sender.frameId]?.documentId !== sender.documentId) return;
      delete frames[sender.frameId];
      await chrome.storage.session.set({ [tabKey(tabId)]: frames });
      await paintBadge(tabId, frames);
    }).catch(() => {});
    return;
  }
  if (message.type === "ADMUTE_REPORT" && sender.tab && (allowed(sender.url) || allowed(sender.origin))) {
    const tabId = sender.tab.id;
    enqueue(tabId, async () => {
      const frames = await readFrames(tabId);
      frames[sender.frameId] = { state: message.status?.state || "waiting", documentId: sender.documentId };
      await chrome.storage.session.set({ [tabKey(tabId)]: frames });
      await paintBadge(tabId, frames);
    }).catch(() => {});
    return;
  }
  // Commands are accepted only from extension pages, not from a website's content script.
  if (!sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  if (message.type === "ADMUTE_PLAYBACK_TAB") {
    (async () => {
      if (!["pause", "resume", "release"].includes(message.action)) throw new Error("Comando inválido.");
      const frames = await collect(message.tabId);
      const candidates = frames.filter(frame => frame.playback?.available);
      if (candidates.length !== 1) throw new Error("Mantenha apenas um player aberto nesta aba para controlar a pausa.");
      return chrome.tabs.sendMessage(message.tabId, { type: "ADMUTE_PLAYBACK", action: message.action }, { frameId: candidates[0].frameId });
    })().then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "ADMUTE_GET_TAB" || message.type === "ADMUTE_RELEASE_TAB") {
    collect(message.tabId, Boolean(message.diagnostic), message.type === "ADMUTE_RELEASE_TAB" ? "ADMUTE_RELEASE" : "ADMUTE_STATUS")
      .then(frames => sendResponse({ frames }))
      .catch(() => sendResponse({ frames: [], error: "Não foi possível conectar ao player." }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  enqueue(tabId, () => chrome.storage.session.remove(tabKey(tabId))).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status !== "loading") return;
  enqueue(tabId, async () => {
    await chrome.storage.session.remove(tabKey(tabId));
    await paintBadge(tabId, {});
  }).catch(() => {});
});
