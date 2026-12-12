(() => {
  "use strict";
  const api = globalThis.AdMute;

  function rangesOf(video) {
    const ranges = [];
    for (let index = 0; index < video.seekable.length; index++) ranges.push([video.seekable.start(index), video.seekable.end(index)]);
    return ranges;
  }

  function isLive(video) {
    if (video.duration === Infinity) return true;
    let scope = video.parentElement;
    for (let depth = 0; scope && depth < 5; depth++, scope = scope.parentElement) {
      if (["BODY", "HTML", "MAIN"].includes(scope.tagName)) break;
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      let node; let budget = 600;
      while ((node = walker.nextNode()) && budget-- > 0) {
        if (!/^(?:ao vivo|live)$/i.test(node.textContent.trim())) continue;
        const label = node.parentElement;
        if (label.closest('[class*="subtitle" i],[class*="caption" i],script,style')) continue;
        if (label.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !label.closest("[hidden]")) return true;
      }
    }
    return false;
  }

  class PauseKeeper {
    constructor() {
      this.video = null;
      this.saved = null;
      this.pending = null;
      this.timer = null;
      this.internalPause = false;
      this.enabled = false;
      this.blocked = false;
      this.message = "Inicie um vídeo para usar a pausa protegida.";
      this.onPause = () => {
        if (this.internalPause) { this.internalPause = false; return; }
        if (!this.enabled || this.blocked || this.video.ended) return;
        this.remember();
      };
      this.onPlay = () => {
        if (!this.enabled || this.blocked || !this.saved || this.pending) return;
        this.beginResume();
      };
      this.onMedia = () => this.verify();
      this.onEnded = () => this.forget("Reprodução encerrada.");
      this.onInput = event => {
        const target = event.composedPath()[0];
        if (target?.closest?.("input,textarea,[contenteditable=true]") && event.type === "keydown") return;
        const seekingKey = event.type === "keydown" && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key);
        const seekingControl = event.type === "pointerdown" && target?.closest?.('input[type="range"],[role="slider"],[class*="seek" i],[class*="progress" i],[aria-label*="rewind" i],[aria-label*="avançar" i],[aria-label*="voltar" i]');
        if (seekingKey || seekingControl || (this.pending && event.type === "pointerdown")) this.forget("Busca manual: o ponto anterior foi liberado.");
      };
    }

    remember() {
      if (!Number.isFinite(this.video.currentTime)) return;
      this.stopTimer();
      this.saved = { time: this.video.currentTime, source: this.video.currentSrc, route: location.pathname };
      this.message = "Ponto da pausa salvo. Pode combinar a retomada com seus amigos.";
    }

    stopTimer() {
      clearInterval(this.timer); this.timer = null; this.pending = null;
    }

    forget(message = "Ponto salvo liberado.") {
      this.stopTimer(); this.saved = null; this.message = message;
    }

    sameContent() {
      return this.saved?.route === location.pathname && this.saved.source === this.video?.currentSrc;
    }

    sync(videos, enabled, blocked) {
      const live = videos.length === 1 && isLive(videos[0]);
      const video = enabled && live ? videos[0] : null;
      this.enabled = enabled;
      this.blocked = blocked;
      if (video !== this.video) {
        this.detach();
        this.video = video;
        if (video) {
          video.addEventListener("pause", this.onPause, true);
          video.addEventListener("play", this.onPlay, true);
          video.addEventListener("ended", this.onEnded);
          for (const event of ["playing", "timeupdate", "progress", "loadedmetadata", "seeked"]) video.addEventListener(event, this.onMedia);
          document.addEventListener("pointerdown", this.onInput, true);
          document.addEventListener("keydown", this.onInput, true);
          this.message = "Pause pelo player ou pelo botão abaixo para salvar o ponto.";
        }
      }
      if (!enabled) this.forget("Pausa protegida desligada.");
      else if (!video) this.forget(videos.length > 1 ? "Há vários vídeos. Abra apenas o player que deseja controlar." : videos.length ? "Pausa protegida disponível somente em transmissões ao vivo." : "Inicie uma live para usar a pausa protegida.");
      else if (blocked) this.forget("A retomada protegida fica suspensa durante anúncios.");
      else if (this.saved && !this.sameContent()) this.forget("O conteúdo mudou. O ponto anterior foi descartado.");
      this.verify();
    }

    beginResume() {
      if (!this.sameContent()) { this.forget("O conteúdo mudou. Pause novamente para salvar outro ponto."); return false; }
      this.pending = { started: performance.now(), attempts: 0, lastAttempt: -Infinity };
      this.timer = setInterval(() => this.verify(), 100);
      return this.verify();
    }

    fail(message) {
      this.stopTimer();
      this.message = message;
      if (this.video && !this.video.paused) { this.internalPause = true; this.video.pause(); }
      return false;
    }

    verify() {
      if (!this.pending || !this.video || !this.saved) return true;
      if (!this.sameContent()) { this.forget("O conteúdo mudou. O ponto anterior foi descartado."); return false; }
      const now = performance.now();
      const elapsed = (now - this.pending.started) / 1000;
      // Bound correction to the transition out of pause, not normal playback.
      const expected = this.saved.time + (this.video.paused ? 0 : elapsed * this.video.playbackRate);
      // Buffering may keep currentTime still even after play; don't seek forward
      // just because wall-clock time passed while the player was loading.
      const close = this.video.currentTime >= this.saved.time - 1 && this.video.currentTime <= expected + 1;
      if (elapsed >= 3) {
        if (!close) return this.fail("O player não manteve o ponto. A reprodução foi pausada; tente novamente ou libere o ponto.");
        this.stopTimer(); this.saved = null; this.message = "Retomado do ponto salvo."; return true;
      }
      if (close) { this.message = "Retomando do ponto salvo…"; return true; }
      const ranges = rangesOf(this.video);
      const valid = ranges.some(([start, end]) => expected >= start && expected < end);
      if (!valid) {
        if (!ranges.length && elapsed < 2) { this.message = "Aguardando o player disponibilizar o trecho salvo…"; return false; }
        return this.fail("O trecho pausado não está disponível no player. Libere o ponto para continuar de onde o site permitir.");
      }
      if (now - this.pending.lastAttempt < 400) return true;
      if (this.pending.attempts >= 3) return this.fail("O player recusou a retomada. O ponto salvo foi preservado para você tentar novamente.");
      this.pending.attempts++;
      this.pending.lastAttempt = now;
      try {
        this.video.currentTime = expected;
        this.message = "Restaurando o ponto salvo…";
        return true;
      } catch { return this.fail("O player não permitiu voltar ao trecho salvo."); }
    }

    async command(action) {
      if (!this.enabled || !this.video) throw new Error("Ative a pausa protegida e mantenha apenas um vídeo aberto.");
      if (this.blocked) throw new Error("Espere o anúncio terminar para usar a retomada protegida.");
      if (action === "release") { this.forget(); return; }
      if (action === "pause") {
        this.remember();
        if (!this.video.paused) { this.internalPause = true; this.video.pause(); }
        return;
      }
      if (action !== "resume") throw new Error("Comando inválido.");
      if (!this.saved) throw new Error("Pause primeiro para salvar o ponto da retomada.");
      this.stopTimer();
      if (!this.beginResume()) {
        // The player can be temporarily loading, but never play at a wrong point.
        if (this.pending) this.stopTimer();
        throw new Error(this.message);
      }
      try { await this.video.play(); }
      catch {
        this.stopTimer(); this.message = "O navegador recusou a reprodução. Use o play do player para tentar novamente.";
        throw new Error(this.message);
      }
      this.verify();
    }

    snapshot() {
      return {
        available: Boolean(this.video), enabled: this.enabled, blockedAds: this.blocked,
        paused: this.video?.paused ?? true,
        currentTime: this.video && Number.isFinite(this.video.currentTime) ? this.video.currentTime : null,
        savedTime: this.saved?.time ?? null,
        seekable: this.video ? rangesOf(this.video) : [],
        resuming: Boolean(this.pending), message: this.message
      };
    }

    detach() {
      if (this.video) {
        this.video.removeEventListener("pause", this.onPause, true);
        this.video.removeEventListener("play", this.onPlay, true);
        this.video.removeEventListener("ended", this.onEnded);
        for (const event of ["playing", "timeupdate", "progress", "loadedmetadata", "seeked"]) this.video.removeEventListener(event, this.onMedia);
      }
      document.removeEventListener("pointerdown", this.onInput, { capture: true });
      document.removeEventListener("keydown", this.onInput, { capture: true });
      this.video = null; this.internalPause = false; this.forget();
    }
  }

  Object.assign(api, { PauseKeeper });
})();
