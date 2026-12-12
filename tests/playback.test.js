import test from "node:test";
import assert from "node:assert/strict";
await import("../src/core.js");
await import("../src/playback.js");
const { PauseKeeper } = globalThis.AdMute;
globalThis.document = new EventTarget();
globalThis.location = { pathname: "/live/ufc" };

class LiveVideo extends EventTarget {
  constructor() {
    super(); this.currentTime = 120; this.currentSrc = "https://fixture/live";
    this.paused = false; this.ended = false; this.duration = Infinity; this.playbackRate = 1;
    this.volume = .37; this.muted = false; this.ranges = [[0, 300]];
  }
  get seekable() { return { length: this.ranges.length, start: i => this.ranges[i][0], end: i => this.ranges[i][1] }; }
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
  async play() { this.paused = false; this.dispatchEvent(new Event("play")); }
}
function setup() {
  const video = new LiveVideo(); const keeper = new PauseKeeper(); keeper.sync([video], true, false);
  return { video, keeper };
}

test("pausa nativa salva o ponto e play recupera após salto para o ao vivo", () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.currentTime = 290; video.play();
    assert.ok(Math.abs(video.currentTime - 120) < 1);
    assert.equal(video.volume, .37); assert.equal(video.muted, false);
  } finally { keeper.detach(); }
});
test("retomada do controle próprio recupera reinício no zero", async () => {
  const { video, keeper } = setup();
  try {
    await keeper.command("pause"); video.currentTime = 0; await keeper.command("resume");
    assert.equal(video.paused, false); assert.ok(Math.abs(video.currentTime - 120) < 1);
  } finally { keeper.detach(); }
});
test("ponto expirado pausa e preserva marcador sem buscar outro instante", () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.ranges = [[200, 400]]; video.currentTime = 390; video.play();
    assert.equal(video.paused, true); assert.equal(video.currentTime, 390);
    assert.equal(keeper.snapshot().savedTime, 120); assert.match(keeper.snapshot().message, /não está disponível/);
  } finally { keeper.detach(); }
});
test("live sem janela de retorno não promete recuperar trecho descartado", () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.currentTime = 240; video.ranges = []; video.play();
    keeper.pending.started -= 2100; keeper.verify();
    assert.equal(video.paused, true); assert.equal(keeper.snapshot().savedTime, 120);
  } finally { keeper.detach(); }
});
test("buffering após play não avança o relógio da mídia artificialmente", () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.play(); keeper.pending.started -= 3100; keeper.verify();
    assert.equal(video.currentTime, 120); assert.equal(video.paused, false); assert.equal(keeper.snapshot().savedTime, null);
  } finally { keeper.detach(); }
});
test("anúncios, troca de fonte, desativação e vários vídeos descartam o marcador", () => {
  for (const mode of ["ad", "source", "disabled", "multiple"]) {
    const { video, keeper } = setup();
    try {
      video.pause();
      if (mode === "source") video.currentSrc = "https://fixture/another";
      keeper.sync(mode === "multiple" ? [video, new LiveVideo()] : [video], mode !== "disabled", mode === "ad");
      assert.equal(keeper.snapshot().savedTime, null, mode);
    } finally { keeper.detach(); }
  }
});
test("limite de tentativas evita disputa contínua com o player", () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.currentTime = 280; video.play();
    for (let i = 0; i < 3; i++) {
      video.currentTime = 280;
      if (keeper.pending) keeper.pending.lastAttempt = -Infinity;
      keeper.verify();
    }
    assert.equal(video.paused, true); assert.equal(keeper.snapshot().resuming, false);
  } finally { keeper.detach(); }
});
test("reprodução recusada deixa o ponto disponível para nova tentativa", async () => {
  const { video, keeper } = setup();
  try {
    video.pause(); video.play = async () => { throw new Error("NotAllowedError"); };
    await assert.rejects(keeper.command("resume"), /navegador recusou/);
    assert.equal(keeper.snapshot().savedTime, 120); assert.equal(video.paused, true);
  } finally { keeper.detach(); }
});
test("liberar ponto cancela a proteção e não inicia reprodução sozinho", async () => {
  const { video, keeper } = setup();
  try {
    video.pause(); await keeper.command("release");
    assert.equal(video.paused, true); assert.equal(keeper.snapshot().savedTime, null);
  } finally { keeper.detach(); }
});
