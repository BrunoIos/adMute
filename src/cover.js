(() => {
  "use strict";
  const api = globalThis.AdMute;

  class AdCover {
    constructor() {
      this.records = new Map();
      this.frame = null;
      this.refreshLayer = () => {
        for (const record of this.records.values()) {
          if (record.host.matches(":popover-open")) record.host.hidePopover();
        }
        this.layout();
      };
    }

    create(video) {
      const host = document.createElement("div");
      host.setAttribute("data-admute-cover", "");
      host.setAttribute("aria-hidden", "true");
      host.setAttribute("popover", "manual");
      host.inert = true;
      host.style.cssText = "all:initial!important;position:fixed!important;inset:auto!important;margin:0!important;padding:0!important;border:0!important;box-sizing:border-box!important;pointer-events:none!important;overflow:hidden!important;background:#000!important;z-index:2147483647!important;";
      const shadow = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = ":host::backdrop{display:none!important;pointer-events:none!important}img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;user-select:none}";
      const image = document.createElement("img");
      image.alt = "";
      image.draggable = false;
      const record = { video, host, image, loaded: false, failed: false };
      image.addEventListener("load", () => {
        if (!this.records.has(video)) return;
        record.loaded = true;
        this.layout();
      });
      image.addEventListener("error", () => {
        if (!this.records.has(video)) return;
        record.failed = true;
        if (host.matches(":popover-open")) host.hidePopover();
      });
      shadow.append(style, image);
      this.records.set(video, record);
      document.documentElement.append(host);
      image.src = chrome.runtime.getURL("ad-break.png");
      return record;
    }

    sync(videos) {
      const targets = new Set(videos);
      for (const [video, record] of this.records) {
        if (!targets.has(video) || !record.host.isConnected) {
          record.host.remove();
          this.records.delete(video);
        }
      }
      for (const video of targets) if (!this.records.has(video)) this.create(video);
      if (this.records.size) {
        document.addEventListener("fullscreenchange", this.refreshLayer);
        this.layout();
      } else this.clear();
    }

    layout() {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      for (const record of this.records.values()) {
        const { video, host } = record;
        const rect = video.getBoundingClientRect();
        if (!video.isConnected || !host.isConnected || !record.loaded || rect.width <= 0 || rect.height <= 0) {
          if (host.matches(":popover-open")) host.hidePopover();
          continue;
        }
        for (const [name, value] of Object.entries({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })) {
          if (host.style.getPropertyValue(name) !== value) host.style.setProperty(name, value, "important");
        }
        // Popovers are rendered above the page and its fullscreen player without
        // changing the player DOM, playback or the video's own styles.
        if (!host.matches(":popover-open")) {
          try { host.showPopover(); } catch { /* Retry on the next layout after navigation. */ }
        }
      }
      if (this.records.size) this.frame = requestAnimationFrame(() => this.layout());
    }

    clear() {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      document.removeEventListener("fullscreenchange", this.refreshLayer);
      for (const record of this.records.values()) record.host.remove();
      this.records.clear();
    }

    get count() { return [...this.records.values()].filter(record => record.host.matches(":popover-open")).length; }
    get imageError() { return [...this.records.values()].some(record => record.failed); }
  }

  Object.assign(api, { AdCover });
})();
