import test from "node:test";
import assert from "node:assert/strict";
await import("../src/core.js");
const { adText, countdown, settingsFrom, BreakGate, AudioGuard } = globalThis.AdMute;

test("reconhece rótulos curtos em português e inglês", () => {
  for (const text of ["Anúncio", "Publicidade", "Anúncio 1 de 2", "Anúncio (1 de 3) · 00:25", "Advertisement 0:30", "Ad 2 of 3", "Anúncio termina em 15 segundos", "Ad · 15s"]) {
    assert.ok(adText(text), text);
  }
});
test("rejeita prosa, títulos e contadores sem rótulo", () => {
  for (const text of ["Anúncio do novo filme", "O anúncio", "Ad Astra", "Loading", "00:30", "Publicidade e marketing", "Adblock detectado", "Minha propaganda favorita"]) {
    assert.equal(adText(text), null, text);
  }
});
test("distingue rótulo simples de rótulo com contador", () => {
  assert.equal(adText("Anúncio").hasCounter, false);
  assert.equal(adText("AD 1 OF 2").hasCounter, true);
  assert.equal(countdown("00:30"), true);
  assert.equal(countdown("30 segundos restantes"), true);
  assert.equal(countdown("1 de 2"), true);
  assert.equal(countdown("Minha série 00:30"), false);
});
test("normaliza configurações antigas ou inválidas sem habilitar modo de observação por acidente", () => {
  assert.deepEqual(settingsFrom(), { enabled: true, observeOnly: false, customSelector: "", protectPause: true });
  assert.deepEqual(settingsFrom({ enabled: false, observeOnly: "true", customSelector: " .ad " }), { enabled: false, observeOnly: false, customSelector: ".ad", protectPause: true });
});
test("mantém o intervalo em pequenas lacunas e encerra após a tolerância", () => {
  const gate = new BreakGate();
  assert.equal(gate.update(true, 0), true);
  assert.equal(gate.update(false, 500), true);
  assert.equal(gate.update(true, 800), true);
  assert.equal(gate.update(false, 1999), true);
  assert.equal(gate.update(false, 2000), false);
});
test("libera imediatamente se o vídeo desaparece", () => {
  const gate = new BreakGate();
  gate.update(true, 0);
  assert.equal(gate.update(false, 20, false), false);
  assert.equal(gate.update(false, 30, true), false);
});

class Video extends EventTarget {
  constructor(muted = false) { super(); this.value = muted; this.volume = .37; }
  get muted() { return this.value; }
  set muted(value) { if (this.value === value) return; this.value = value; this.dispatchEvent(new Event("volumechange")); }
}

test("silencia e restaura sem alterar volume", () => {
  const video = new Video();
  const guard = new AudioGuard();
  guard.sync([video]); assert.equal(video.muted, true); assert.equal(guard.ownedCount, 1);
  guard.sync([video]); guard.releaseAll();
  assert.equal(video.muted, false); assert.equal(video.volume, .37); assert.equal(guard.ownedCount, 0);
});
test("preserva vídeo previamente silenciado", () => {
  const video = new Video(true);
  const guard = new AudioGuard();
  guard.sync([video]); assert.equal(guard.ownedCount, 0);
  guard.releaseAll(); assert.equal(video.muted, true);
});
test("restaura vídeo antigo e silencia substituto", () => {
  const oldVideo = new Video(), newVideo = new Video();
  const guard = new AudioGuard();
  guard.sync([oldVideo]); guard.sync([newVideo]);
  assert.equal(oldVideo.muted, false); assert.equal(newVideo.muted, true);
  guard.releaseAll(); assert.equal(newVideo.muted, false);
});
test("cede ao desmute externo sem entrar em disputa", () => {
  const video = new Video(); let overrides = 0;
  const guard = new AudioGuard(() => { overrides++; guard.releaseAll(); });
  guard.sync([video]); video.muted = false;
  assert.equal(overrides, 1); assert.equal(video.muted, false); assert.equal(guard.ownedCount, 0);
});
test("mudança de volume durante anúncio é preservada sem liberar mute", () => {
  const video = new Video(); let overrides = 0;
  const guard = new AudioGuard(() => overrides++);
  guard.sync([video]); video.volume = .81; video.dispatchEvent(new Event("volumechange"));
  assert.equal(overrides, 0); assert.equal(video.muted, true);
  guard.releaseAll(); assert.equal(video.volume, .81);
});
test("liberação é idempotente e não força desmute após controle externo", () => {
  const video = new Video(); const guard = new AudioGuard();
  guard.sync([video]); video.muted = false; guard.releaseAll(); guard.releaseAll();
  assert.equal(video.muted, false);
});
