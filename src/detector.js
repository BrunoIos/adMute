(() => {
  "use strict";
  const api = globalThis.AdMute;
  const PLAYER = [
    "#player", "#player-container", "#video-player", ".video-player", ".video-player-container",
    ".video-js", ".jwplayer", ".bitmovinplayer-container", ".bmpui-ui-uicontainer",
    '[data-testid="video-player"]', '[data-testid="player"]', "[data-player]"
  ].join(",");
  const AD_STATE = [
    ".video-js.vjs-ad-playing", ".jwplayer.jw-flag-ads", '[data-ad-state="playing"]',
    '[data-ad-status="playing"]', '[data-ad-playing="true"]'
  ].join(",");
  const INDICATOR = [
    '[class*="ad-label" i]', '[class*="adlabel" i]', '[class*="ad-countdown" i]',
    '[class*="adcountdown" i]', '[class*="ad-info" i]', '[class*="adinfo" i]',
    '[class*="ad-message" i]', '[class*="admessage" i]', '[class*="ad-timer" i]',
    '[class*="adTimer" i]', '[class*="ad-duration" i]', '[class*="advertisement" i]',
    '[data-testid*="ad-label" i]', '[data-testid*="ad-countdown" i]',
    '[data-testid*="ad-timer" i]', '[aria-label^="Anúncio" i]',
    '[aria-label^="Publicidade" i]', '[aria-label^="Advertisement" i]'
  ].join(",");
  const EXCLUDE = 'script,style,noscript,template,textarea,[contenteditable="true"],[class*="caption" i],[class*="subtitle" i],[class*="text-track" i],[class*="texttrack" i]';
  const PARAMOUNT_AD = ".ad-info-manager";

  function parentOf(node) { return node.parentElement || node.getRootNode()?.host || null; }

  function visibility(element) {
    if (!element?.isConnected) return { visible: false, hiddenReason: "detached" };
    for (let node = element; node; node = parentOf(node)) {
      // ARIA controls accessibility exposure, not whether the indicator is drawn.
      if (node.hidden) return { visible: false, hiddenReason: "hidden-attribute" };
      const style = getComputedStyle(node);
      if (style.display === "none") return { visible: false, hiddenReason: "display-none" };
      if (style.visibility === "hidden") return { visible: false, hiddenReason: "visibility-hidden" };
      if (style.visibility === "collapse") return { visible: false, hiddenReason: "visibility-collapse" };
      if (Number(style.opacity) === 0) return { visible: false, hiddenReason: "opacity-zero" };
    }
    if (![...element.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) {
      return { visible: false, hiddenReason: "no-rendered-box" };
    }
    return { visible: true, hiddenReason: null };
  }

  function visible(element) { return visibility(element).visible; }

  function paramountManager(element) {
    for (let node = element; node; node = parentOf(node)) if (node.matches?.(PARAMOUNT_AD)) return node;
    return null;
  }

  function containsComposed(scope, element) {
    for (let node = element; node; node = parentOf(node)) if (node === scope) return true;
    return false;
  }

  function excluded(element) {
    for (let node = element; node; node = parentOf(node)) if (node.matches?.(EXCLUDE)) return true;
    return false;
  }

  function describe(element, source, text) {
    return { source, tag: element.tagName.toLowerCase(), text: String(text || "").trim().slice(0, 160) };
  }

  function paramountEvidence(marker) {
    if (!marker.classList.contains("show") || marker.classList.contains("remove") || !visible(marker) || excluded(marker)) return null;
    const label = marker.querySelector(".ad-info-manager-copy");
    if (!label || !visible(label) || !api.adText(label.textContent)) return null;
    // Read the label and countdown independently: the container starts with the number.
    const counter = marker.querySelector(".ad-info-manager-circular-loader-copy");
    const rawSeconds = counter?.textContent.trim() || "";
    const seconds = /^\d+$/.test(rawSeconds) && Number.isSafeInteger(Number(rawSeconds)) ? Number(rawSeconds) : null;
    const text = label.textContent.trim() + (seconds !== null && visible(counter) ? ` · ${seconds}s` : "");
    return describe(marker, "paramount-ad-info", text);
  }

  function nearbyCountdown(element) {
    // A separate countdown must be adjacent to the label, not the movie's progress bar.
    const parent = element.parentElement;
    if (!parent || parent.childElementCount > 8 || parent.textContent.length > 240) return false;
    return [...parent.children].some(child => child !== element && api.countdown(child.textContent) && visible(child));
  }

  function inspectScope(scope, customSelector, paramountIndicators, videos) {
    if (customSelector) {
      let matches;
      try { matches = [...(scope.matches?.(customSelector) ? [scope] : []), ...scope.querySelectorAll(customSelector)]; }
      catch { return { error: "Seletor personalizado inválido." }; }
      const marker = matches.find(node => visible(node) && !excluded(node));
      if (marker) return { evidence: describe(marker, "custom-selector", "Indicador personalizado visível") };
    }

    const paramount = paramountIndicators.find(item => containsComposed(scope, item.marker));
    if (paramount && videos.filter(video => containsComposed(scope, video)).length === 1) {
      return { evidence: paramount.evidence };
    }

    const states = [...(scope.matches?.(AD_STATE) ? [scope] : []), ...scope.querySelectorAll(AD_STATE)];
    const activeState = states.find(node => !paramountManager(node) && visible(node));
    if (activeState) return { evidence: describe(activeState, "player-state", "Estado explícito de anúncio no player") };

    for (const node of scope.querySelectorAll(INDICATOR)) {
      // This component is handled exclusively above. Inner "show" and labels can
      // remain after the OUTER manager is inactive, or its video can be ambiguous.
      if (paramountManager(node) || excluded(node) || !visible(node)) continue;
      const text = node.getAttribute("aria-label") || node.textContent;
      const label = api.adText(text);
      if (label || api.countdown(text)) return { evidence: describe(node, "ad-indicator", text) };
    }

    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let textNode;
    let inspected = 0;
    while ((textNode = walker.nextNode()) && ++inspected <= 2500) {
      const label = api.adText(textNode.textContent);
      if (!label) continue;
      const element = textNode.parentElement;
      if (!element || paramountManager(element) || excluded(element) || !visible(element)) continue;
      // A plain word in a caption/title must not silence a movie.
      const joined = element.textContent.length <= 160 && api.adText(element.textContent);
      if (label.hasCounter || joined?.hasCounter || nearbyCountdown(element)) {
        return { evidence: describe(element, "label-and-counter", joined?.text || label.text) };
      }
    }
    return {};
  }

  class Detector {
    constructor() { this.roots = [document]; this.scopes = []; this.lastDiscovery = -Infinity; }
    discover(now) {
      if (now - this.lastDiscovery < 3000) return;
      this.lastDiscovery = now;
      this.roots = [document];
      let budget = 15000;
      for (let index = 0; index < this.roots.length && budget > 0; index++) {
        const walker = document.createTreeWalker(this.roots[index], NodeFilter.SHOW_ELEMENT);
        let node;
        while ((node = walker.nextNode()) && budget-- > 0) if (node.shadowRoot) this.roots.push(node.shadowRoot);
      }
    }
    scan(customSelector = "", now = performance.now()) {
      this.discover(now);
      const videos = this.roots.flatMap(root => [...root.querySelectorAll("video")]).filter(video => {
        const rect = video.getBoundingClientRect();
        return visible(video) && rect.width >= 160 && rect.height >= 90;
      });
      const paramountIndicators = this.roots.flatMap(root => [...root.querySelectorAll(PARAMOUNT_AD)])
        .map(marker => ({ marker, evidence: paramountEvidence(marker) })).filter(item => item.evidence);
      const detections = [];
      const cache = new Map();
      let error = null;
      for (const video of videos) {
        let scope = parentOf(video);
        for (let depth = 0; scope && depth < 7; depth++, scope = parentOf(scope)) {
          if (["BODY", "HTML", "MAIN"].includes(scope.tagName)) break;
          // Never cross from one player/card into a container of independent players.
          const scopedVideos = scope.querySelectorAll("video");
          if (scopedVideos.length > 2) break;
          if (!cache.has(scope)) cache.set(scope, inspectScope(scope, customSelector, paramountIndicators, videos));
          const result = cache.get(scope);
          error = result.error || error;
          if (result.evidence) { detections.push({ video, evidence: result.evidence }); break; }
          if (scope.matches(PLAYER)) break;
        }
      }
      // Paramount's overlay can be a sibling of an inner player container.
      // Only this verified component gets the fallback, in the SAME document,
      // and only when selecting its video is unambiguous.
      if (!error && !detections.length && videos.length === 1 && paramountIndicators.length) {
        detections.push({ video: videos[0], evidence: paramountIndicators[0].evidence });
      }
      // Separate video elements may be used for content and ads. Prefer playing videos.
      this.scopes = [...cache.keys()];
      const playing = detections.filter(item => !item.video.paused && !item.video.ended);
      return { videos, detections: playing.length ? playing : detections, error };
    }
    diagnostics() {
      const candidates = new Set(this.roots.flatMap(root => [...root.querySelectorAll(INDICATOR)].slice(0, 20)));
      let budget = 5000;
      for (const scope of this.scopes) {
        if (!scope.isConnected || candidates.size >= 30 || budget <= 0) continue;
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode()) && budget-- > 0 && candidates.size < 30) {
          const text = api.normalize(node.textContent);
          if (text.length <= 160 && /\b(?:anuncios?|publicidade|propaganda|advertisements?|ads?|commercials?)\b/.test(text) && node.parentElement && !excluded(node.parentElement)) candidates.add(node.parentElement);
        }
      }
      return [...candidates].slice(0, 30).map(node => ({
        ...describe(node, "candidate", node.getAttribute("aria-label") || node.textContent),
        id: node.id.slice(0, 100), classes: [...node.classList].slice(0, 6).join(" ").slice(0, 160),
        ariaHidden: node.getAttribute("aria-hidden"), ...visibility(node)
      }));
    }
  }

  Object.assign(api, { Detector });
})();
