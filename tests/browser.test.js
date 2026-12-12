import { before, after, beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, mkdir, cp, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const testExtension = path.join(root, "artifacts", "test-extension");
const html = await readFile(new URL("fixtures/player.html", import.meta.url), "utf8");
const paramountAd = await readFile(new URL("fixtures/paramount-ad.html", import.meta.url), "utf8");
const media = Buffer.alloc(44 + 30 * 8000 * 2);
media.write("RIFF", 0); media.writeUInt32LE(media.length - 8, 4); media.write("WAVEfmt ", 8);
media.writeUInt32LE(16, 16); media.writeUInt16LE(1, 20); media.writeUInt16LE(1, 22);
media.writeUInt32LE(8000, 24); media.writeUInt32LE(16000, 28); media.writeUInt16LE(2, 32); media.writeUInt16LE(16, 34);
media.write("data", 36); media.writeUInt32LE(media.length - 44, 40);
let context, worker, page, tabId, extensionId;
const errors = [];

async function eventually(check, message, timeout = 7000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  assert.fail(message);
}
async function muted(value, target = page) {
  await eventually(() => target.locator("#main-video").evaluate(video => video.muted).then(actual => actual === value), `esperado muted=${value}`);
}
async function status(diagnostic = false) {
  return worker.evaluate(({ id, diagnostic }) => chrome.tabs.sendMessage(id, { type: "ADMUTE_STATUS", diagnostic }, { frameId: 0 }), { id: tabId, diagnostic });
}
async function installParamount(options = {}) {
  await page.evaluate(({ markup, options }) => {
    document.querySelector("#ad-indicator").remove();
    const holder = document.createElement("div"); holder.innerHTML = markup;
    const marker = holder.firstElementChild;
    if (options.style) marker.style.cssText = options.style;
    if (options.label !== undefined) marker.querySelector(".ad-info-manager-copy").textContent = options.label;
    marker.querySelector("svg").style.cssText = "width:36px;height:36px";
    const player = document.querySelector(".stream-player");
    if (options.outside) {
      player.classList.add("video-player");
      player.after(marker);
    } else player.append(marker);
  }, { markup: paramountAd, options });
}
async function settings(patch) {
  await worker.evaluate(async patch => {
    const saved = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...saved.settings, ...patch } });
  }, patch);
}
async function popup() {
  const ready = context.waitForEvent("page");
  await worker.evaluate(url => chrome.tabs.create({ url, active: false }), `chrome-extension://${extensionId}/popup/popup.html`);
  const popupPage = await ready;
  await popupPage.waitForLoadState("domcontentloaded");
  await popupPage.waitForFunction(() => !document.getElementById("enabled").disabled);
  return popupPage;
}

before(async () => {
  await mkdir(testExtension, { recursive: true });
  for (const entry of ["manifest.json", "background.js", "src", "popup", "icons", "help.html"]) {
    await cp(path.join(root, entry), path.join(testExtension, entry), { recursive: true });
  }
  await copyFile(path.join(root, "ad-break.png"), path.join(testExtension, "ad-break.png"));
  context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: [`--disable-extensions-except=${testExtension}`, `--load-extension=${testExtension}`, "--autoplay-policy=no-user-gesture-required"]
  });
  [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");
  extensionId = new URL(worker.url()).host;
  await context.route("https://www.paramountplus.com/**", route => route.fulfill({ contentType: "text/html", body: html }));
  await context.route("https://www.paramountplus.com/test-audio.wav", route => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || "");
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), media.length - 1) : media.length - 1;
    return route.fulfill({ status: range ? 206 : 200, contentType: "audio/wav", body: media.subarray(start, end + 1),
      headers: { "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${media.length}` } : {}) } });
  });
  await context.route("https://example.test/**", route => route.fulfill({ contentType: "text/html", body: html }));
  context.on("page", current => current.on("pageerror", error => errors.push(error.message)));
  await mkdir(path.join(root, "artifacts"), { recursive: true });
});
after(async () => { await context?.close(); assert.deepEqual(errors, [], "erros de JavaScript no navegador"); });
beforeEach(async () => {
  await settings({ enabled: true, observeOnly: false, customSelector: "" });
  page = await context.newPage();
  await page.goto("https://www.paramountplus.com/test-player/");
  await page.evaluate(() => window.fixtureReady);
  await page.bringToFront();
  tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  await eventually(async () => { try { return (await status()).state === "watching"; } catch { return false; } }, "content script conectado");
});
afterEach(async () => { for (const current of context.pages()) if (current.url() !== "about:blank") await current.close(); });

test("mute e restauração no anúncio sem pausar ou alterar volume", async () => {
  const before = await page.locator("video").evaluate(video => ({ time: video.currentTime, volume: video.volume, rate: video.playbackRate }));
  await page.evaluate(() => showAd()); await muted(true);
  assert.equal((await status()).state, "muted");
  await eventually(() => page.locator("video").evaluate(video => video.currentTime).then(time => time > before.time + .15), "vídeo continua avançando");
  await page.evaluate(() => hideAd()); await muted(false);
  const after = await page.locator("video").evaluate(video => ({ volume: video.volume, rate: video.playbackRate, paused: video.paused }));
  assert.deepEqual(after, { volume: before.volume, rate: before.rate, paused: false });
  assert.equal((await status()).breaks, 1);
});

test("ignora marcador oculto, legendas, texto externo e duração isolada", async () => {
  await page.evaluate(() => {
    document.getElementById("outside-label").hidden = false;
    document.querySelector(".subtitles").hidden = false;
    document.querySelector(".video-slot").insertAdjacentHTML("beforeend", '<span>00:30</span><span>Anúncio do novo filme</span>');
  });
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
  assert.equal((await status()).state, "watching");
});

test("preserva mute anterior e alterações de volume", async () => {
  await page.locator("video").evaluate(video => { video.muted = true; });
  await page.evaluate(() => showAd());
  await eventually(async () => (await status()).state === "already-muted", "mute anterior reconhecido");
  await page.locator("video").evaluate(video => { video.volume = .81; });
  await page.evaluate(() => hideAd());
  await eventually(async () => (await status()).state === "watching", "fim do intervalo");
  assert.equal(await page.locator("video").evaluate(video => video.muted), true);
  assert.equal(await page.locator("video").evaluate(video => video.volume), .81);
});

test("respeita desmute manual até o próximo intervalo", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  await page.locator("video").evaluate(video => { video.muted = false; });
  await eventually(async () => (await status()).state === "released", "controle cedido ao usuário");
  await new Promise(resolve => setTimeout(resolve, 850));
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
  await page.evaluate(() => hideAd());
  await eventually(async () => (await status()).state === "watching", "intervalo encerrado");
  await page.evaluate(() => showAd()); await muted(true);
});

test("lacuna curta entre anúncios mantém o mute e um único intervalo", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  await page.evaluate(() => hideAd());
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(await page.locator("video").evaluate(video => video.muted), true);
  await page.evaluate(() => { document.getElementById("counter").textContent = "00:15"; showAd(); });
  assert.equal((await status()).breaks, 1);
});

test("troca e remoção do elemento de vídeo restauram o elemento anterior", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  await page.evaluate(async () => {
    window.oldVideo = document.querySelector("video");
    const replacement = document.createElement("video"); replacement.id = "main-video"; replacement.srcObject = window.fixtureStream;
    window.oldVideo.replaceWith(replacement); await replacement.play();
  });
  await muted(true);
  assert.equal(await page.evaluate(() => window.oldVideo.muted), false);
  await page.evaluate(() => { window.removedVideo = document.querySelector("video"); window.removedVideo.remove(); });
  await eventually(async () => (await status()).state === "waiting", "remoção detectada");
  assert.equal(await page.evaluate(() => window.removedVideo.muted), false);
});

test("desativar e modo observação liberam o áudio imediatamente", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  await settings({ observeOnly: true }); await muted(false);
  assert.equal((await status()).state, "observing");
  await settings({ observeOnly: false }); await muted(true);
  await settings({ enabled: false }); await muted(false);
  assert.equal((await status()).state, "disabled");
});

test("indicador personalizado funciona e seletor inválido falha com áudio livre", async () => {
  await page.evaluate(() => {
    document.querySelector(".stream-player").insertAdjacentHTML("beforeend", '<span class="custom-marker">Intervalo comercial em andamento</span>');
  });
  await settings({ customSelector: ".custom-marker" }); await muted(true);
  await settings({ customSelector: "[" }); await muted(false);
  assert.equal((await status()).state, "error");
  await settings({ customSelector: "" });
  await eventually(async () => (await status()).state === "watching", "configuração recuperada");
});

test("detecta estado explícito e indicador semântico do player", async () => {
  await page.evaluate(() => { document.querySelector(".stream-player").setAttribute("data-ad-state", "playing"); });
  await muted(true); assert.equal((await status()).evidence.source, "player-state");
  await page.evaluate(() => {
    document.querySelector(".stream-player").removeAttribute("data-ad-state");
    document.querySelector(".stream-player").insertAdjacentHTML("beforeend", '<span class="ad-label">Advertisement</span>');
  });
  await eventually(async () => (await status()).evidence.source === "ad-indicator", "marcador semântico reconhecido");
});

test("navegação interna descarta o player anterior e acompanha o próximo", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  await page.evaluate(() => {
    window.oldVideo = document.querySelector("video");
    document.querySelector("main").innerHTML = "<p>Catálogo</p>";
    history.pushState({}, "", "/test-player/next/");
  });
  await eventually(async () => (await status()).state === "waiting", "catálogo identificado");
  assert.equal(await page.evaluate(() => window.oldVideo.muted), false);
  await page.evaluate(async () => {
    document.querySelector("main").innerHTML = '<section class="stream-player"><video id="main-video"></video><div class="indicator">Anúncio 1 de 2 · 00:20</div></section>';
    const video = document.querySelector("video"); video.srcObject = window.fixtureStream; await video.play();
  });
  await muted(true);
});

test("observa player em shadow DOM aberto", async () => {
  await page.evaluate(async () => {
    document.querySelector("main").innerHTML = '<div id="shadow-host"></div>';
    const shadow = document.querySelector("#shadow-host").attachShadow({ mode: "open" });
    shadow.innerHTML = '<style>video{width:640px;height:360px;display:block}</style><section><video id="main-video"></video><div>Anúncio 1 de 2 · 00:15</div></section>';
    const video = shadow.querySelector("video"); video.srcObject = window.fixtureStream; await video.play();
  });
  await muted(true);
});

test("status do popup, pausa, botão de áudio e diagnóstico funcionam na extensão carregada", async () => {
  await page.evaluate(() => showAd()); await muted(true);
  const panel = await popup();
  await eventually(() => panel.locator("#status-title").textContent().then(text => text === "Intervalo em silêncio"), "popup conectado");
  await panel.locator("body").screenshot({ path: path.join(root, "artifacts", "popup-muted.png") });
  await panel.locator("#release").click(); await muted(false);
  await eventually(async () => (await status()).state === "released", "botão libera intervalo");
  await panel.locator("#observe").check();
  await eventually(async () => (await status()).settings.observeOnly, "configuração salva pelo popup");
  await panel.locator("#diagnostics summary").click();
  await panel.locator("#selector").fill("["); await panel.locator("#save-selector").click();
  assert.match(await panel.locator("#feedback").textContent(), /inválido/);
  await panel.locator("#copy").click();
  await eventually(() => panel.locator("#diagnostic-output").inputValue().then(text => text.includes('"app": "AdMute"')), "relatório criado");
  const diagnostic = JSON.parse(await panel.locator("#diagnostic-output").inputValue());
  assert.ok(diagnostic.frames.some(frame => frame.candidates.some(candidate => candidate.id === "ad-label")), "diagnóstico inclui marcador genérico do player");
  await panel.locator("#enabled").uncheck();
  await eventually(async () => (await status()).state === "disabled", "popup desativa extensão");
});

test("frames do Paramount+ são agregados e outros domínios não recebem a extensão", async () => {
  await page.evaluate(() => { document.querySelector("main").innerHTML = '<iframe src="https://www.paramountplus.com/frame/"></iframe>'; });
  await eventually(() => Promise.resolve(page.frames().some(frame => frame.url().includes("/frame/"))), "frame carregado");
  const frame = page.frames().find(frame => frame.url().includes("/frame/"));
  await frame.evaluate(() => window.fixtureReady); await frame.evaluate(() => showAd()); await muted(true, frame);
  await frame.locator("[data-admute-cover]:popover-open").waitFor();
  const panel = await popup();
  await eventually(() => panel.locator("#status-title").textContent().then(text => text === "Intervalo em silêncio"), "popup agrega frame");
  await page.evaluate(() => document.querySelector("iframe").remove());
  await eventually(() => panel.locator("#status-title").textContent().then(text => text === "Tudo pronto por aqui"), "popup descarta frame removido");
  await eventually(async () => (await worker.evaluate(id => chrome.action.getBadgeText({ tabId: id }), tabId)) === "", "badge liberado após remoção do frame");
  await panel.close();
  await page.goto("https://example.test/player");
  await page.evaluate(() => window.fixtureReady); await page.evaluate(() => showAd());
  await new Promise(resolve => setTimeout(resolve, 850));
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
});

test("tela cheia e saída da página preservam a restauração de áudio", async () => {
  await page.evaluate(() => document.querySelector(".stream-player").requestFullscreen());
  await page.evaluate(() => showAd()); await muted(true);
  await page.evaluate(() => hideAd()); await muted(false);
  await page.evaluate(() => document.exitFullscreen());
  await page.evaluate(() => showAd()); await muted(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await muted(true);
});

test("Paramount: HTML recebido silencia com ARIA e contador inteiro, e restaura ao receber remove", async () => {
  await installParamount(); await muted(true);
  for (const seconds of [164, 53, 20, 0]) {
    await page.locator(".ad-info-manager-circular-loader-copy").evaluate((node, seconds) => { node.textContent = seconds; }, seconds);
    const current = await status(true);
    assert.equal(current.evidence.source, "paramount-ad-info");
    assert.equal(current.evidence.text, `Anúncio · ${seconds}s`);
    assert.equal(current.breaks, 1);
    const label = current.candidates.find(candidate => candidate.classes === "ad-info-manager-copy");
    assert.equal(label.visible, true);
    assert.equal(label.ariaHidden, "true");
    assert.equal(label.hiddenReason, null);
  }
  // The inner node keeps "show", and no CSS hides it: the outer state must win.
  await page.locator(".ad-info-manager").evaluate(node => { node.classList.add("remove"); });
  await muted(false);
  assert.equal((await status()).state, "watching");
});

test("Paramount: perder show encerra o intervalo mesmo com descendentes visíveis", async () => {
  await installParamount(); await muted(true);
  await page.locator(".ad-info-manager").evaluate(node => node.classList.remove("show"));
  await muted(false);
  assert.equal((await status()).state, "watching");
  assert.equal(await page.locator(".ad-info-manager-content").evaluate(node => node.classList.contains("show")), true);
});

test("Paramount: associa indicador fora do contêiner interno ao único vídeo elegível", async () => {
  await installParamount({ outside: true }); await muted(true);
  assert.equal((await status()).evidence.source, "paramount-ad-info");
});

test("Paramount: indicador sem associação não silencia quando há dois vídeos elegíveis", async () => {
  await page.evaluate(async () => {
    const video = document.createElement("video"); video.id = "second-video"; video.srcObject = window.fixtureStream;
    document.querySelector(".video-slot").append(video); await video.play();
  });
  // Both videos share the same player. Generic matching must not bypass ambiguity.
  await installParamount();
  assert.equal((await status()).videoCount, 2);
  assert.equal((await status()).state, "watching");
  assert.deepEqual(await page.locator("video").evaluateAll(videos => videos.map(video => video.muted)), [false, false]);
  await page.evaluate(() => {
    const player = document.querySelector(".stream-player"); player.classList.add("video-player");
    player.after(document.querySelector(".ad-info-manager"));
  });
  assert.equal((await status()).state, "watching");
  assert.deepEqual(await page.locator("video").evaluateAll(videos => videos.map(video => video.muted)), [false, false]);
});

test("Paramount: associação local preserva o áudio de outro player", async () => {
  await page.evaluate(async () => {
    const other = document.createElement("section"); other.className = "video-player";
    const video = document.createElement("video"); video.id = "second-video"; video.srcObject = window.fixtureStream;
    other.append(video); document.querySelector("main").append(other); await video.play();
  });
  await installParamount(); await muted(true);
  assert.equal((await status()).videoCount, 2);
  assert.equal(await page.locator("#second-video").evaluate(video => video.muted), false);
});

test("Paramount: estilos e hidden realmente ocultam o indicador, inclusive em ancestrais", async () => {
  await installParamount({ style: "display:none" });
  const cases = [
    ["display:none", "display-none"], ["visibility:hidden", "visibility-hidden"],
    ["visibility:collapse", "visibility-collapse"], ["opacity:0", "opacity-zero"]
  ];
  for (const [style, reason] of cases) {
    await page.locator(".ad-info-manager").evaluate((node, style) => { node.style.cssText = style; }, style);
    const current = await status(true);
    assert.equal(current.state, "watching");
    const label = current.candidates.find(candidate => candidate.classes === "ad-info-manager-copy");
    assert.equal(label.visible, false); assert.equal(label.hiddenReason, reason);
  }
  await page.locator(".ad-info-manager").evaluate(node => { node.hidden = true; node.style.cssText = ""; });
  assert.equal((await status(true)).candidates.find(candidate => candidate.classes === "ad-info-manager-copy").hiddenReason, "hidden-attribute");
  await page.locator(".ad-info-manager").evaluate(node => { node.hidden = false; }); await muted(true);
  await page.locator(".ad-info-manager").evaluate(node => {
    const wrapper = document.createElement("div"); wrapper.style.display = "none"; node.replaceWith(wrapper); wrapper.append(node);
  });
  await muted(false);
  assert.equal((await status()).state, "watching");
});

test("Paramount: contador sem rótulo válido e números em outras áreas não acionam mute", async () => {
  await installParamount({ label: "" });
  await page.evaluate(() => {
    document.querySelector(".stream-player").insertAdjacentHTML("beforeend", '<div><span>164</span><span>Anúncio</span></div><span>53</span>');
  });
  assert.equal((await status()).state, "watching");
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
});

test("indicador genérico renderizado com aria-hidden continua visualmente detectável", async () => {
  await page.evaluate(() => {
    document.querySelector(".stream-player").insertAdjacentHTML("beforeend", '<div aria-hidden="true"><span class="ad-label">Advertisement</span></div>');
  });
  await muted(true);
  assert.equal((await status()).evidence.source, "ad-indicator");
});

async function covered(count) {
  await eventually(async () => (await status()).coveredVideos === count, `esperado ${count} vídeo(s) coberto(s)`);
}

test("imagem cobre só o vídeo durante o anúncio e o áudio volta ao estado anterior", async () => {
  const before = await page.locator("video").evaluate(video => ({ muted: video.muted, volume: video.volume, paused: video.paused }));
  await installParamount(); await muted(true); await covered(1);
  const geometry = await page.evaluate(() => {
    const host = document.querySelector("[data-admute-cover]");
    const video = document.querySelector("video");
    const rect = node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; };
    const box = video.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { video: rect(video), cover: rect(host), pointerEvents: getComputedStyle(host).pointerEvents, hitsVideo: hit === video };
  });
  assert.deepEqual(geometry.video, geometry.cover);
  assert.equal(geometry.pointerEvents, "none");
  assert.equal(geometry.hitsVideo, true);
  await page.screenshot({ path: path.join(root, "artifacts", "cover-layout-test.png") });
  await page.locator(".ad-info-manager").evaluate(node => node.classList.remove("show"));
  await muted(false); await covered(0);
  assert.equal(await page.locator("[data-admute-cover]").count(), 0);
  assert.deepEqual(await page.locator("video").evaluate(video => ({ muted: video.muted, volume: video.volume, paused: video.paused })), before);
});

test("imagem funciona com vídeo previamente mudo e mantém mute e volume ao terminar", async () => {
  await page.locator("video").evaluate(video => { video.muted = true; video.volume = .61; });
  await installParamount(); await covered(1);
  assert.equal((await status()).state, "already-muted");
  await page.locator(".ad-info-manager").evaluate(node => node.classList.add("remove"));
  await covered(0);
  assert.deepEqual(await page.locator("video").evaluate(video => ({ muted: video.muted, volume: video.volume })), { muted: true, volume: .61 });
});

test("imagem acompanha tela cheia, redimensionamento e rolagem", async () => {
  await installParamount(); await covered(1);
  await page.evaluate(() => document.querySelector(".stream-player").requestFullscreen());
  await covered(1);
  await eventually(() => page.evaluate(() => {
    const a = document.querySelector("video").getBoundingClientRect();
    const b = document.querySelector("[data-admute-cover]").getBoundingClientRect();
    return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
  }), "imagem alinhada em tela cheia");
  await page.evaluate(() => document.exitFullscreen());
  await page.setViewportSize({ width: 1000, height: 500 });
  await page.evaluate(() => { document.body.style.minHeight = "2000px"; window.scrollTo(0, 50); });
  await eventually(() => page.evaluate(() => document.querySelector("video").getBoundingClientRect().top === document.querySelector("[data-admute-cover]").getBoundingClientRect().top), "imagem acompanha rolagem");
  await page.locator(".ad-info-manager").evaluate(node => node.classList.remove("show"));
  await covered(0); await muted(false);
});

test("imagem sai ao liberar áudio, observar, desligar ou sair da página", async () => {
  await installParamount(); await covered(1);
  await worker.evaluate(id => chrome.tabs.sendMessage(id, { type: "ADMUTE_RELEASE" }, { frameId: 0 }), tabId);
  await covered(0); await muted(false);
  await page.locator(".ad-info-manager").evaluate(node => node.classList.remove("show"));
  await eventually(async () => (await status()).state === "watching", "intervalo encerrado");
  await page.locator(".ad-info-manager").evaluate(node => node.classList.add("show")); await covered(1);
  await settings({ observeOnly: true }); await covered(0); await muted(false);
  await settings({ observeOnly: false }); await covered(1);
  await settings({ enabled: false }); await covered(0); await muted(false);
  await settings({ enabled: true }); await covered(1);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  assert.equal(await page.locator("[data-admute-cover]").count(), 0);
  assert.equal(await page.locator("video").evaluate(video => video.muted), false);
});

test("trocar o vídeo durante o anúncio troca a imagem e restaura ambos ao final", async () => {
  await installParamount(); await covered(1);
  await page.evaluate(async () => {
    window.oldVideo = document.querySelector("video");
    const replacement = document.createElement("video"); replacement.id = "main-video"; replacement.volume = .42;
    replacement.srcObject = window.fixtureStream; window.oldVideo.replaceWith(replacement); await replacement.play();
  });
  await muted(true); await covered(1);
  assert.equal(await page.locator("[data-admute-cover]").count(), 1);
  assert.equal(await page.evaluate(() => window.oldVideo.muted), false);
  await page.locator(".ad-info-manager").evaluate(node => node.classList.remove("show"));
  await muted(false); await covered(0);
  assert.equal(await page.locator("video").evaluate(video => video.volume), .42);
});

async function seekablePlayer(live = true) {
  await page.evaluate(async live => {
    const video = document.querySelector("video");
    video.pause(); video.srcObject = null;
    if (live) document.querySelector(".stream-player").insertAdjacentHTML("beforeend", '<span id="live-label">AO VIVO</span>');
    video.src = "/test-audio.wav"; await video.play();
  }, live);
  await page.waitForFunction(() => { const ranges = document.querySelector("video").seekable; return ranges.length > 0 && ranges.end(0) > 20; });
  await page.locator("video").evaluate(video => { video.currentTime = 12; });
  await eventually(() => page.locator("video").evaluate(video => !video.seeking), "mídia de teste pronta");
  await status();
}

test("pausa protegida da live corrige o reinício feito pelo player ao dar play", async () => {
  await seekablePlayer();
  await page.locator("video").evaluate(video => video.pause());
  await eventually(async () => (await status()).playback.savedTime > 11, "ponto salvo");
  const saved = (await status()).playback.savedTime;
  await page.locator("video").evaluate(async video => {
    video.addEventListener("play", () => { video.currentTime = 0; }, { once: true });
    await video.play();
  });
  await eventually(() => page.locator("video").evaluate(video => video.currentTime).then(time => time >= saved - 1 && time < saved + 3), "retomada recupera o ponto");
  assert.equal(await page.locator("video").evaluate(video => video.volume), .37);
});

test("filme ou série sem indicador de live não recebe proteção de pausa", async () => {
  await seekablePlayer(false);
  assert.equal((await status()).playback.available, false);
  await page.locator("video").evaluate(video => video.pause());
  assert.equal((await status()).playback.savedTime, null);
});

test("controles do popup pausam, retomam e liberam o ponto da live", async () => {
  await seekablePlayer();
  const panel = await popup(); await panel.locator("#playback-panel summary").click();
  await panel.locator("#pause-live").click();
  await eventually(async () => (await status()).playback.savedTime > 11, "popup salva ponto");
  assert.equal(await page.locator("video").evaluate(video => video.paused), true);
  await panel.locator("#resume-live").click();
  await eventually(() => page.locator("video").evaluate(video => !video.paused), "popup retoma vídeo");
  await eventually(async () => !(await status()).playback.resuming, "retomada concluída");
  await panel.locator("#pause-live").click();
  await eventually(async () => (await status()).playback.savedTime !== null, "nova pausa salva");
  await panel.locator("#release-point").click();
  await eventually(async () => (await status()).playback.savedTime === null, "popup libera ponto");
  await panel.locator("#protect-pause").uncheck();
  await eventually(async () => !(await status()).playback.enabled, "proteção desligada");
});
