"use strict";
const $ = id => document.getElementById(id);
const { settingsFrom } = globalThis.AdMute;
let settings;
let tabId;
let busy = false;
let lastFrames = [];
let settingQueue = Promise.resolve();

const STATES = {
  disabled: ["PAUSADO", "AdMute pausado", "Ative quando quiser silenciar os próximos anúncios."],
  waiting: ["AGUARDANDO", "Tudo pronto por aqui", "Inicie um vídeo no Paramount+ para acompanhar os intervalos."],
  watching: ["ACOMPANHANDO", "Aproveite o conteúdo", "O áudio será silenciado quando um anúncio for identificado."],
  muted: ["ANÚNCIO", "Intervalo em silêncio", "O anúncio segue normalmente. O som volta ao terminar o intervalo."],
  observing: ["OBSERVANDO", "Anúncio identificado", "O modo de observação mantém o áudio como está."],
  released: ["ÁUDIO LIBERADO", "Este intervalo tem som", "Sua escolha foi respeitada. O mute volta no próximo intervalo."],
  "already-muted": ["JÁ SILENCIADO", "O vídeo já estava mudo", "Vamos preservar sua escolha quando o conteúdo voltar."],
  error: ["ATENÇÃO", "Confira a detecção", "O áudio está liberado. Veja os detalhes no diagnóstico."],
  disconnected: ["SEM CONEXÃO", "Abra seu Paramount+", "Se o vídeo já estiver aberto, atualize a página para conectar o AdMute."]
};
const PRIORITY = ["muted", "error", "observing", "released", "already-muted", "watching", "waiting", "disabled"];

function duration(ms) {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

function timestamp(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60].map(part => String(part).padStart(2, "0")).join(":");
}

function feedback(text, error = false) {
  $("feedback").textContent = text;
  $("feedback").dataset.error = String(error);
}

function renderSettings() {
  $("enabled").checked = settings.enabled;
  $("observe").checked = settings.observeOnly;
  $("protect-pause").checked = settings.protectPause;
  $("enabled-label").textContent = settings.enabled ? "AdMute ativado" : "AdMute pausado";
  document.body.dataset.disabled = String(!settings.enabled);
  if (document.activeElement !== $("selector")) $("selector").value = settings.customSelector;
}

function render(frames) {
  lastFrames = frames;
  const state = !settings.enabled ? "disabled" : PRIORITY.find(value => frames.some(frame => frame.state === value)) || "disconnected";
  const [tag, title, description] = STATES[state];
  $("status-card").dataset.state = state;
  $("status-tag").textContent = tag;
  $("status-title").textContent = title;
  $("status-description").textContent = state === "watching" && settings.observeOnly
    ? "Modo de observação ativo: a detecção não altera o áudio." : description;
  $("break-count").textContent = frames.reduce((total, frame) => total + (frame.breaks || 0), 0);
  $("muted-time").textContent = duration(frames.reduce((total, frame) => total + (frame.mutedMs || 0), 0));
  $("release").disabled = !frames.some(frame => frame.mutedVideos > 0);
  const source = frames.find(frame => frame.error) || frames.find(frame => frame.evidence);
  $("signal").textContent = frames.some(frame => frame.coverImageMissing)
    ? "Áudio silenciado. Para exibir a imagem, salve ad-break.png na pasta da extensão e recarregue o AdMute e a página."
    : source?.error || source?.evidence?.text || "Nenhum indicador detectado. A detecção usa sinais do player, não a duração do vídeo.";
  const playable = frames.filter(frame => frame.playback?.available);
  const playback = playable.length === 1 ? playable[0].playback : frames.find(frame => frame.playback)?.playback;
  const canControl = settings.enabled && settings.protectPause && playable.length === 1 && !playback.blockedAds;
  $("playback-status").textContent = playable.length > 1 ? "Há vários players nesta aba. Mantenha apenas a live desejada."
    : !settings.enabled || !settings.protectPause ? "Ative o AdMute e a proteção da pausa para usar este recurso." : playback?.message || "Abra uma transmissão ao vivo.";
  $("saved-time").textContent = timestamp(playback?.savedTime);
  $("playback-time").textContent = timestamp(playback?.currentTime);
  $("seek-window").textContent = playback?.seekable?.length
    ? playback.seekable.map(([start, end]) => `${timestamp(start)} até ${timestamp(end)}`).join(" · ")
    : "Sem trecho de retorno disponível neste momento.";
  $("pause-live").disabled = !canControl || playback.paused;
  $("resume-live").disabled = !canControl || playback.savedTime === null || playback.resuming;
  $("release-point").disabled = !canControl || playback.savedTime === null;
}

async function refresh(diagnostic = false) {
  if (!Number.isInteger(tabId)) return [];
  const response = await chrome.runtime.sendMessage({ type: "ADMUTE_GET_TAB", tabId, diagnostic });
  render(response?.frames || []);
  return response?.frames || [];
}

function save(patch) {
  settingQueue = settingQueue.catch(() => {}).then(async () => {
    const saved = await chrome.storage.local.get("settings");
    const next = settingsFrom({ ...settingsFrom(saved.settings), ...patch });
    await chrome.storage.local.set({ settings: next });
    settings = next; renderSettings(); await refresh();
  }).catch(() => feedback("Não foi possível salvar. Feche e abra o AdMute novamente.", true));
  return settingQueue;
}

$("enabled").addEventListener("change", () => save({ enabled: $("enabled").checked }));
$("observe").addEventListener("change", () => save({ observeOnly: $("observe").checked }));
$("protect-pause").addEventListener("change", () => save({ protectPause: $("protect-pause").checked }));
for (const [id, action] of [["pause-live", "pause"], ["resume-live", "resume"], ["release-point", "release"]]) {
  $(id).addEventListener("click", async () => {
    $(id).disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: "ADMUTE_PLAYBACK_TAB", tabId, action });
      $("playback-feedback").textContent = result.ok ? "" : result.error;
      await refresh();
    } catch { $("playback-feedback").textContent = "Atualize o Paramount+ para reconectar o controle da live."; }
  });
}
$("save-selector").addEventListener("click", async () => {
  const selector = $("selector").value.trim();
  try { if (selector) document.querySelector(selector); }
  catch { feedback("Seletor CSS inválido. Corrija o campo antes de salvar.", true); return; }
  await save({ customSelector: selector });
  feedback(selector ? "Indicador personalizado salvo. Confira a detecção no próximo anúncio." : "Detecção automática restaurada.");
});
$("release").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "ADMUTE_RELEASE_TAB", tabId });
    render(result.frames || []);
  } catch { feedback("Atualize a página do Paramount+ para reconectar.", true); }
});
$("copy").addEventListener("click", async () => {
  try {
    const frames = await refresh(true);
    const report = JSON.stringify({ app: "AdMute", version: chrome.runtime.getManifest().version, createdAt: new Date().toISOString(), settings, frames }, null, 2);
    $("diagnostic-output").value = report;
    try { await navigator.clipboard.writeText(report); feedback("Diagnóstico copiado. Nenhum dado foi enviado pela extensão."); }
    catch {
      $("diagnostic-output").hidden = false;
      $("diagnostic-output").select();
      feedback("Pressione Ctrl+C para copiar o diagnóstico selecionado.");
    }
  } catch { feedback("Não foi possível obter o diagnóstico. Atualize o Paramount+.", true); }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  settings = settingsFrom(changes.settings.newValue); renderSettings(); render(lastFrames);
});

async function start() {
  try {
    const [saved, tabs] = await Promise.all([chrome.storage.local.get("settings"), chrome.tabs.query({ active: true, currentWindow: true })]);
    settings = settingsFrom(saved.settings); tabId = tabs[0]?.id;
    renderSettings();
    $("enabled").disabled = false; $("observe").disabled = false;
    $("protect-pause").disabled = false;
    await refresh();
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try { await refresh(); } catch { render([]); } finally { busy = false; }
    }, 1000);
  } catch {
    settings ||= settingsFrom(); render([]);
    $("status-description").textContent = "Feche e abra a extensão novamente para reconectar.";
  }
}
start();
