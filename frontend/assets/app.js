(() => {
  "use strict";

  const API_BASE = (document.body.dataset.apiBase || "https://viddownyload-be.onrender.com").replace(/\/$/, "");
  const HISTORY_KEY = "yyyclips_history_v2";
  const HISTORY_LIMIT = 15;
  const OWNER_KEY_STORAGE = "yyyclips_owner_key";
  const THEME_KEY = "yyyclips_theme";

  const PLATFORM_INFO = {
    instagram_reels: { label: "Instagram Reel", hint: "Public Reel detected — MP4 or audio ready." },
    instagram_stories: { label: "Instagram Story", hint: "Public Story detected — private stories require cookies." },
    instagram: { label: "Instagram", hint: "Public Instagram post detected." },
    youtube_shorts: { label: "YouTube Shorts", hint: "YouTube Short detected — vertical MP4 or audio ready." },
    youtube_music: { label: "YouTube Music", hint: "Track detected — MP3 or M4A recommended." },
    youtube: { label: "YouTube", hint: "YouTube video detected — up to 4K MP4, MP3, or M4A." },
    twitter: { label: "X / Twitter", hint: "Public X post detected." },
    pinterest: { label: "Pinterest", hint: "Pinterest pin detected — video or cover image ready." },
    tiktok: { label: "TikTok", hint: "Public TikTok video detected." },
    facebook: { label: "Facebook", hint: "Public Facebook video detected." },
    reddit: { label: "Reddit", hint: "Reddit video post detected." },
    vimeo: { label: "Vimeo", hint: "Vimeo video detected." },
    twitch: { label: "Twitch", hint: "Twitch clip/VOD detected." },
    other: { label: "Supported URL", hint: "Link looks valid — ready to fetch metadata or download." },
  };

  // State
  const state = {
    mode: ["bulk", "live"].includes(document.body.dataset.defaultMode) ? document.body.dataset.defaultMode : "single",
    clipMode: "range", // range | from_now
    format: document.body.dataset.defaultFormat || "mp4", // mp4 | mp3 | m4a
    ownerKey: localStorage.getItem(OWNER_KEY_STORAGE) || "",
    ownerActive: false,
    maxBulk: 3,
    dailyLimit: 5,
    liveDailyLimit: 6,
    liveMaxStdSec: 900,
    liveMaxOwnerSec: null,
    turnstileEnabled: false,
    turnstileSiteKey: null,
    turnstileWidgetId: null,
    turnstileToken: null,
    busy: false,
    previewAbort: null,
    debounceTimer: null,
    lastPreview: null,
    pollTimer: null,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const el = {
    themeToggle: $("theme-toggle"),
    ownerToggle: $("owner-toggle"),
    ownerLabel: $("owner-btn-label"),
    ownerDrawer: $("owner-drawer"),
    ownerStatusPill: $("owner-status-pill"),
    ownerKeyInput: $("owner-key-input"),
    ownerSaveBtn: $("owner-save-btn"),
    ownerClearBtn: $("owner-clear-btn"),
    ownerStatsBtn: $("owner-stats-btn"),
    ownerStatsPanel: $("owner-stats-panel"),
    modeSingle: $("mode-single"),
    modeBulk: $("mode-bulk"),
    modeLive: $("mode-live"),
    singlePane: $("single-pane"),
    bulkPane: $("bulk-pane"),
    livePane: $("live-pane"),
    liveChip: $("live-chip"),
    clipModeRange: $("clip-mode-range"),
    clipModeNow: $("clip-mode-now"),
    clipRangeFields: $("clip-range-fields"),
    clipNowFields: $("clip-now-fields"),
    clipStart: $("clip-start"),
    clipEnd: $("clip-end"),
    clipLengthLabel: $("clip-length-label"),
    liveDurationSec: $("live-duration-sec"),
    urlBox: $("url-box"),
    urlInput: $("video-url"),
    clearUrlBtn: $("clear-url-btn"),
    pasteBtn: $("paste-btn"),
    detectRow: $("detect-row"),
    platformChip: $("platform-chip"),
    platformText: $("platform-text"),
    validationMsg: $("validation-msg"),
    bulkInput: $("bulk-urls"),
    bulkPasteBtn: $("bulk-paste-btn"),
    bulkCount: $("bulk-count"),
    fmtMp4: $("fmt-mp4"),
    fmtMp3: $("fmt-mp3"),
    fmtM4a: $("fmt-m4a"),
    settingsRow: $("settings-row"),
    qualityWrap: $("quality-wrap"),
    qualitySelect: $("quality-select"),
    fpsWrap: $("fps-wrap"),
    fpsSelect: $("fps-select"),
    bitrateWrap: $("bitrate-wrap"),
    bitrateSelect: $("bitrate-select"),
    previewSkeleton: $("preview-skeleton"),
    previewBox: $("preview-box"),
    previewThumb: $("preview-thumb"),
    previewTitle: $("preview-title"),
    previewMeta: $("preview-meta"),
    saveThumbBtn: $("save-thumb-btn"),
    copyCaptionBtn: $("copy-caption-btn"),
    copyTagsBtn: $("copy-tags-btn"),
    captionPreview: $("caption-preview"),
    alertBanner: $("alert-banner"),
    alertText: $("alert-text"),
    turnstileSlot: $("turnstile-slot"),
    singleActions: $("single-actions"),
    previewBtn: $("preview-btn"),
    downloadBtn: $("download-btn"),
    downloadBtnText: $("download-btn-text"),
    bulkActions: $("bulk-actions"),
    copyLinksBtn: $("copy-links-btn"),
    bulkDownloadBtn: $("bulk-download-btn"),
    bulkDownloadText: $("bulk-download-text"),
    progressCard: $("progress-card"),
    progressSpinner: $("progress-spinner"),
    progressStage: $("progress-stage"),
    progressStats: $("progress-stats"),
    progressFill: $("progress-fill"),
    queueList: $("queue-list"),
    directLinksBox: $("direct-links-box"),
    directLinksText: $("direct-links-text"),
    directLinksCopyBtn: $("direct-links-copy-btn"),
    quotaLine: $("quota-line"),
    historySection: $("history-section"),
    historyList: $("history-list"),
    clearHistoryBtn: $("clear-history-btn"),
  };

  if (!el.urlInput && !el.bulkInput) return;

  // ---------------- Theme ----------------
  function applyTheme(theme) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
    if (el.themeToggle) {
      el.themeToggle.setAttribute("aria-label", next === "dark" ? "Switch to light mode" : "Switch to dark mode");
      el.themeToggle.setAttribute("title", next === "dark" ? "Light mode" : "Dark mode");
    }
  }
  applyTheme(localStorage.getItem(THEME_KEY) || "dark");
  el.themeToggle?.addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
  });

  // ---------------- Utilities ----------------
  function extractFirstUrl(text) {
    if (!text) return "";
    const match = String(text).match(/https?:\/\/[^\s<>"']+/i);
    return match ? match[0].replace(/[),.;!?]+$/, "") : "";
  }

  function isValidPublicUrl(value) {
    try {
      const parsed = new URL(value.trim());
      if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) return false;
      if (parsed.username || parsed.password) return false;
      const host = parsed.hostname.toLowerCase();
      if (host === "localhost" || host.endsWith(".local")) return false;
      return host.includes(".");
    } catch {
      return false;
    }
  }

  function detectPlatform(url) {
    try {
      const parsed = new URL(url.trim());
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
      const path = parsed.pathname.toLowerCase();
      if (["youtube.com", "youtu.be", "music.youtube.com"].includes(host) || host.endsWith(".youtube.com")) {
        if (path.includes("/shorts/")) return "youtube_shorts";
        if (host === "music.youtube.com") return "youtube_music";
        return "youtube";
      }
      if (host === "instagram.com" || host.endsWith(".instagram.com")) {
        if (path.includes("/stories/")) return "instagram_stories";
        if (path.includes("/reel/") || path.includes("/reels/")) return "instagram_reels";
        return "instagram";
      }
      if (["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com"].includes(host) || host.endsWith(".twitter.com") || host.endsWith(".x.com")) {
        return "twitter";
      }
      if (host.includes("pinterest.") || host === "pin.it") return "pinterest";
      if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
      if (["facebook.com", "fb.watch"].includes(host) || host.endsWith(".facebook.com")) return "facebook";
      if (["reddit.com", "redd.it"].includes(host) || host.endsWith(".reddit.com")) return "reddit";
      if (host === "vimeo.com" || host.endsWith(".vimeo.com")) return "vimeo";
      if (host === "twitch.tv" || host.endsWith(".twitch.tv")) return "twitch";
      return "other";
    } catch {
      return null;
    }
  }

  function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "";
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, "0");
    return h ? `${h}:${m.toString().padStart(2, "0")}:${s}` : `${m}:${s}`;
  }

  function formatSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0) return "";
    if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
    if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
    return `${Math.round(bps)} B/s`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 ** 2)).toFixed(1)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
  }

  function formatEta(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "";
    if (sec >= 60) return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
    return `${Math.ceil(sec)}s`;
  }

  function showBanner(msg, kind = "error") {
    if (!el.alertBanner || !el.alertText) return;
    el.alertBanner.className = `banner banner-${kind}`;
    el.alertText.textContent = msg;
    el.alertBanner.hidden = false;
  }

  function clearBanner() {
    if (el.alertBanner) el.alertBanner.hidden = true;
  }

  function headersWithAuth(extra = {}) {
    const headers = { ...extra };
    if (state.ownerKey) headers["X-Owner-Key"] = state.ownerKey;
    if (!state.ownerActive && state.turnstileToken) headers["X-Turnstile-Token"] = state.turnstileToken;
    return headers;
  }

  async function parseErrorMessage(response, fallback) {
    try {
      const data = await response.json();
      if (typeof data.detail === "string") return data.detail;
    } catch { /* ignore */ }
    return fallback;
  }

  function triggerNativeDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    if (filename) a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // ---------------- Config & Turnstile (Lazy) ----------------
  async function loadConfig() {
    try {
      const res = await fetch(`${API_BASE}/api/config`);
      if (!res.ok) return;
      const cfg = await res.json();
      state.dailyLimit = cfg.daily_limit || 5;
      state.liveDailyLimit = cfg.live_daily_limit || 6;
      state.liveMaxStdSec = cfg.live_max_seconds_standard || 900;
      state.liveMaxOwnerSec = cfg.live_max_seconds_owner ?? null;
      state.maxBulk = cfg.max_standard_bulk || 3;
      state.turnstileEnabled = Boolean(cfg.turnstile_enabled && cfg.turnstile_site_key);
      state.turnstileSiteKey = cfg.turnstile_site_key || null;
      updateQuotaLine();
      updateBulkCount();
      maybeMountTurnstile();
    } catch { /* Backend may be cold-starting; non-fatal. */ }
  }

  function maybeMountTurnstile() {
    if (!el.turnstileSlot) return;
    if (!state.turnstileEnabled || state.ownerActive || !state.turnstileSiteKey) {
      el.turnstileSlot.hidden = true;
      el.turnstileSlot.innerHTML = "";
      state.turnstileToken = null;
      return;
    }
    el.turnstileSlot.hidden = false;
    if (window.turnstile) {
      renderTurnstileWidget();
      return;
    }
    if (document.getElementById("cf-turnstile-script")) return;
    const s = document.createElement("script");
    s.id = "cf-turnstile-script";
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.defer = true;
    s.onload = () => renderTurnstileWidget();
    document.head.appendChild(s);
  }

  function renderTurnstileWidget() {
    if (!window.turnstile || !el.turnstileSlot || state.ownerActive) return;
    if (state.turnstileWidgetId !== null) return;
    state.turnstileWidgetId = window.turnstile.render(el.turnstileSlot, {
      sitekey: state.turnstileSiteKey,
      theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
      size: "flexible",
      callback: (token) => { state.turnstileToken = token; },
      "expired-callback": () => { state.turnstileToken = null; },
      "error-callback": () => { state.turnstileToken = null; },
    });
  }

  function resetTurnstile() {
    state.turnstileToken = null;
    if (window.turnstile && state.turnstileWidgetId !== null) {
      try { window.turnstile.reset(state.turnstileWidgetId); } catch { /* ignore */ }
    }
  }

  // ---------------- Owner Key & Stats ----------------
  const defaultUrlPlaceholder = el.urlInput?.getAttribute("placeholder") || "";
  function updateQuotaLine() {
    if (!el.quotaLine) return;
    const hasBulk = Boolean(el.modeBulk);
    const hasLive = Boolean(el.modeLive);
    if (state.ownerActive) {
      el.quotaLine.textContent =
        state.mode === "live"
          ? "Owner mode active · Unlimited live/clip uses & duration"
          : "Owner mode active · Unlimited downloads · Turnstile bypassed";
      el.quotaLine.classList.add("is-owner");
    } else if (state.mode === "live") {
      el.quotaLine.textContent = `Live / Clip limit: ${state.liveDailyLimit} free uses per IP / 24h · Up to ${Math.round(state.liveMaxStdSec / 60)} min per clip`;
      el.quotaLine.classList.remove("is-owner");
    } else {
      const parts = [`Standard limit: ${state.dailyLimit} downloads per IP / 24h`];
      if (hasBulk) parts.push(`Bulk up to ${state.maxBulk} links`);
      if (hasLive) parts.push(`Live/Clip: ${state.liveDailyLimit} free`);
      el.quotaLine.textContent = parts.join(" · ");
      el.quotaLine.classList.remove("is-owner");
    }
  }

  async function verifyOwnerKey(key, silent = false) {
    if (!key) {
      state.ownerActive = false;
      syncOwnerUI();
      return false;
    }
    try {
      const res = await fetch(`${API_BASE}/api/owner/verify`, {
        headers: { "X-Owner-Key": key },
      });
      if (res.ok) {
        state.ownerKey = key;
        state.ownerActive = true;
        localStorage.setItem(OWNER_KEY_STORAGE, key);
        syncOwnerUI();
        if (!silent) showBanner("Owner key verified. Unlimited downloads active and Turnstile bypassed.", "ok");
        return true;
      }
      state.ownerActive = false;
      syncOwnerUI();
      if (!silent) showBanner("Invalid owner key. Check the value and try again.", "error");
      return false;
    } catch {
      state.ownerActive = false;
      syncOwnerUI();
      if (!silent) showBanner("Could not reach server to verify owner key right now.", "warn");
      return false;
    }
  }

  function syncOwnerUI() {
    el.ownerToggle?.classList.toggle("is-owner", state.ownerActive);
    if (el.ownerLabel) el.ownerLabel.textContent = state.ownerActive ? "Owner ✓" : "Owner";
    if (el.ownerStatusPill) {
      el.ownerStatusPill.textContent = state.ownerActive ? "Unlimited active" : "Not active";
      el.ownerStatusPill.classList.toggle("is-active", state.ownerActive);
    }
    if (el.ownerStatsBtn) el.ownerStatsBtn.hidden = !state.ownerActive;
    if (el.ownerKeyInput && !el.ownerKeyInput.value && state.ownerKey) el.ownerKeyInput.value = state.ownerKey;
    if (el.liveDurationSec) {
      if (state.ownerActive) el.liveDurationSec.removeAttribute("max");
      else el.liveDurationSec.setAttribute("max", String(state.liveMaxStdSec));
    }
    updateQuotaLine();
    updateClipLengthLabel();
    updateBulkCount();
    maybeMountTurnstile();
  }

  el.ownerToggle?.addEventListener("click", () => {
    const open = !el.ownerDrawer.hidden;
    el.ownerDrawer.hidden = open;
    el.ownerToggle.setAttribute("aria-expanded", String(!open));
    if (!open && el.ownerKeyInput) el.ownerKeyInput.focus();
  });

  el.ownerSaveBtn?.addEventListener("click", async () => {
    const key = (el.ownerKeyInput?.value || "").trim();
    if (!key) {
      showBanner("Enter your owner key first.", "warn");
      return;
    }
    el.ownerSaveBtn.disabled = true;
    await verifyOwnerKey(key, false);
    el.ownerSaveBtn.disabled = false;
  });

  el.ownerClearBtn?.addEventListener("click", () => {
    state.ownerKey = "";
    state.ownerActive = false;
    localStorage.removeItem(OWNER_KEY_STORAGE);
    if (el.ownerKeyInput) el.ownerKeyInput.value = "";
    if (el.ownerStatsPanel) {
      el.ownerStatsPanel.hidden = true;
      el.ownerStatsPanel.innerHTML = "";
    }
    syncOwnerUI();
    showBanner("Owner key removed from this browser.", "warn");
  });

  el.ownerStatsBtn?.addEventListener("click", async () => {
    if (!state.ownerActive || !el.ownerStatsPanel) return;
    el.ownerStatsBtn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}/api/owner/stats`, {
        headers: { "X-Owner-Key": state.ownerKey },
      });
      if (!res.ok) throw new Error(await parseErrorMessage(res, "Could not load stats."));
      const data = await res.json();
      renderOwnerStats(data);
    } catch (err) {
      showBanner(err.message || "Could not load owner stats.", "error");
    } finally {
      el.ownerStatsBtn.disabled = false;
    }
  });

  function renderOwnerStats(d) {
    const maxPlat = Math.max(1, ...(d.top_platforms || []).map((x) => x.count));
    const maxRes = Math.max(1, ...(d.top_resolutions || []).map((x) => x.count));
    const barRows = (list, key, max) =>
      list.length
        ? list
            .map(
              (item) =>
                `<div class="bar-row"><span>${escapeHtml(item[key])}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.round((item.count / max) * 100)}%"></div></div><strong class="tabular">${item.count}</strong></div>`
            )
            .join("")
        : `<p class="validation-msg">No downloads recorded yet.</p>`;

    el.ownerStatsPanel.innerHTML = `
      <div class="owner-stats-grid">
        <div class="stat-cell"><span class="stat-label">Total downloads</span><span class="stat-value">${d.total_downloads || 0}</span></div>
        <div class="stat-cell"><span class="stat-label">Public / Owner</span><span class="stat-value">${d.public_downloads || 0} / ${d.owner_downloads || 0}</span></div>
        <div class="stat-cell"><span class="stat-label">Bulk / Live jobs</span><span class="stat-value">${d.bulk_jobs || 0} / ${d.live_jobs || 0}</span></div>
        <div class="stat-cell"><span class="stat-label">Cache hits</span><span class="stat-value">${d.preview_cache_hits || 0}</span></div>
      </div>
      <div class="stats-bars">
        <div><h3>Top platforms</h3>${barRows(d.top_platforms || [], "platform", maxPlat)}</div>
        <div><h3>Top resolutions</h3>${barRows(d.top_resolutions || [], "resolution", maxRes)}</div>
      </div>`;
    el.ownerStatsPanel.hidden = false;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---------------- Mode & Format Controls ----------------
  function parseTimestampSec(raw) {
    const text = String(raw || "").trim();
    if (!text) return null;
    const parts = text.split(":");
    if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p.trim()))) return null;
    const nums = parts.map((p) => Number(p.trim()));
    if (nums.length === 1) return nums[0];
    if (nums.length === 2) return nums[0] * 60 + nums[1];
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }

  function updateClipLengthLabel() {
    if (!el.clipLengthLabel) return;
    const s = parseTimestampSec(el.clipStart?.value);
    const e = parseTimestampSec(el.clipEnd?.value);
    if (s === null || e === null || e <= s) {
      el.clipLengthLabel.textContent = "Enter valid From < To";
      return;
    }
    const diff = Math.round(e - s);
    const mins = Math.floor(diff / 60);
    const secs = diff % 60;
    const cap = state.ownerActive ? state.liveMaxOwnerSec : state.liveMaxStdSec;
    const label = mins ? `${mins}m ${secs}s` : `${secs}s`;
    el.clipLengthLabel.textContent = cap !== null && diff > cap ? `${label} (exceeds ${Math.round(cap / 60)}m cap)` : `Clip length: ${label}`;
  }

  function setClipMode(cm) {
    state.clipMode = cm === "from_now" ? "from_now" : "range";
    const isNow = state.clipMode === "from_now";
    el.clipModeRange?.setAttribute("aria-pressed", String(!isNow));
    el.clipModeNow?.setAttribute("aria-pressed", String(isNow));
    if (el.clipRangeFields) el.clipRangeFields.hidden = isNow;
    if (el.clipNowFields) el.clipNowFields.hidden = !isNow;
  }

  function setMode(mode) {
    let next = ["bulk", "live"].includes(mode) ? mode : "single";
    if (next === "bulk" && !el.modeBulk) next = "single";
    if (next === "live" && !el.modeLive) next = "single";
    state.mode = next;
    const isBulk = state.mode === "bulk";
    const isLive = state.mode === "live";
    el.modeSingle?.setAttribute("aria-pressed", String(state.mode === "single"));
    el.modeBulk?.setAttribute("aria-pressed", String(isBulk));
    el.modeLive?.setAttribute("aria-pressed", String(isLive));
    if (el.singlePane) el.singlePane.hidden = isBulk;
    if (el.bulkPane) el.bulkPane.hidden = !isBulk;
    if (el.livePane) el.livePane.hidden = !isLive;
    if (el.singleActions) el.singleActions.hidden = isBulk;
    if (el.bulkActions) el.bulkActions.hidden = !isBulk;
    if (el.urlInput) {
      el.urlInput.placeholder = isLive
        ? "Paste a YouTube live, replay, Twitch VOD, or long video URL"
        : defaultUrlPlaceholder;
    }
    if (isBulk) {
      if (el.previewBox) el.previewBox.hidden = true;
      if (el.previewSkeleton) el.previewSkeleton.hidden = true;
    }
    if (el.downloadBtnText && !state.busy) {
      el.downloadBtnText.textContent = isLive
        ? "Download Clip / Stream"
        : state.format === "mp4"
        ? "Download Video"
        : `Download ${state.format.toUpperCase()}`;
    }
    updateQuotaLine();
    clearBanner();
  }

  function setFormat(fmt) {
    state.format = ["mp3", "m4a"].includes(fmt) ? fmt : "mp4";
    const isAudio = state.format !== "mp4";
    el.fmtMp4?.setAttribute("aria-pressed", String(state.format === "mp4"));
    el.fmtMp3?.setAttribute("aria-pressed", String(state.format === "mp3"));
    el.fmtM4a?.setAttribute("aria-pressed", String(state.format === "m4a"));
    if (el.qualityWrap) el.qualityWrap.hidden = isAudio;
    if (el.fpsWrap) el.fpsWrap.hidden = isAudio;
    if (el.bitrateWrap) el.bitrateWrap.hidden = !isAudio;
    if (el.settingsRow) el.settingsRow.className = isAudio ? "settings-row one" : "settings-row";
    if (el.downloadBtnText && !state.busy) {
      el.downloadBtnText.textContent =
        state.mode === "live"
          ? "Download Clip / Stream"
          : isAudio
          ? `Download ${state.format.toUpperCase()}`
          : "Download Video";
    }
  }

  el.modeSingle?.addEventListener("click", () => setMode("single"));
  el.modeBulk?.addEventListener("click", () => setMode("bulk"));
  el.modeLive?.addEventListener("click", () => setMode("live"));
  el.clipModeRange?.addEventListener("click", () => setClipMode("range"));
  el.clipModeNow?.addEventListener("click", () => setClipMode("from_now"));
  el.clipStart?.addEventListener("input", updateClipLengthLabel);
  el.clipEnd?.addEventListener("input", updateClipLengthLabel);
  document.querySelectorAll("[data-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [s, e] = btn.dataset.range.split(",");
      if (el.clipStart) el.clipStart.value = s;
      if (el.clipEnd) el.clipEnd.value = e;
      updateClipLengthLabel();
    });
  });
  document.querySelectorAll("[data-dur]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-dur]").forEach((b) => b.classList.remove("is-selected"));
      btn.classList.add("is-selected");
      if (el.liveDurationSec) el.liveDurationSec.value = btn.dataset.dur;
    });
  });
  el.fmtMp4?.addEventListener("click", () => setFormat("mp4"));
  el.fmtMp3?.addEventListener("click", () => setFormat("mp3"));
  el.fmtM4a?.addEventListener("click", () => setFormat("m4a"));

  // ---------------- URL Validation & Auto-Detect ----------------
  function updateUrlFeedback(rawUrl) {
    const val = (rawUrl || "").trim();
    if (el.clearUrlBtn) el.clearUrlBtn.hidden = !val;
    if (!val) {
      el.urlBox?.classList.remove("is-valid", "is-invalid");
      if (el.platformChip) el.platformChip.hidden = true;
      if (el.validationMsg) {
        el.validationMsg.textContent = "";
        el.validationMsg.className = "validation-msg";
      }
      return false;
    }
    if (!isValidPublicUrl(val)) {
      el.urlBox?.classList.add("is-invalid");
      el.urlBox?.classList.remove("is-valid");
      if (el.platformChip) el.platformChip.hidden = true;
      if (el.validationMsg) {
        el.validationMsg.textContent = "Enter a valid public link starting with https://";
        el.validationMsg.className = "validation-msg is-error";
      }
      return false;
    }
    const platKey = detectPlatform(val) || "other";
    const info = PLATFORM_INFO[platKey] || PLATFORM_INFO.other;
    el.urlBox?.classList.add("is-valid");
    el.urlBox?.classList.remove("is-invalid");
    if (el.platformChip && el.platformText) {
      el.platformText.textContent = info.label;
      el.platformChip.hidden = false;
    }
    if (el.validationMsg) {
      el.validationMsg.textContent = info.hint;
      el.validationMsg.className = "validation-msg";
    }
    return true;
  }

  el.urlInput?.addEventListener("input", () => {
    clearBanner();
    clearTimeout(state.debounceTimer);
    const val = el.urlInput.value;
    state.debounceTimer = setTimeout(() => {
      const ok = updateUrlFeedback(val);
      if (ok && state.lastPreview?.webpage_url !== val.trim()) {
        // Hide stale preview quietly when switching URL
        if (el.previewBox) el.previewBox.hidden = true;
      }
    }, 280);
  });

  el.clearUrlBtn?.addEventListener("click", () => {
    el.urlInput.value = "";
    state.lastPreview = null;
    updateUrlFeedback("");
    if (el.previewBox) el.previewBox.hidden = true;
    if (el.previewSkeleton) el.previewSkeleton.hidden = true;
    if (el.liveChip) el.liveChip.hidden = true;
    clearBanner();
    el.urlInput.focus();
  });

  el.pasteBtn?.addEventListener("click", async () => {
    clearBanner();
    try {
      const text = await navigator.clipboard.readText();
      const extracted = extractFirstUrl(text) || (text || "").trim();
      if (!extracted) {
        showBanner("Your clipboard is empty. Copy a video link first.", "warn");
        return;
      }
      el.urlInput.value = extracted;
      const valid = updateUrlFeedback(extracted);
      if (valid) fetchPreview(extracted, true);
    } catch {
      showBanner("Clipboard access blocked by browser. Paste the link manually into the box.", "warn");
      el.urlInput.focus();
    }
  });

  // Bulk helpers
  function parseBulkUrls() {
    if (!el.bulkInput) return [];
    const seen = new Set();
    const out = [];
    for (const line of el.bulkInput.value.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    return out;
  }

  function updateBulkCount() {
    if (!el.bulkCount) return;
    const count = parseBulkUrls().length;
    const over = !state.ownerActive && count > state.maxBulk;
    el.bulkCount.textContent = state.ownerActive
      ? `${count} unique ${count === 1 ? "link" : "links"} · Unlimited (owner mode)`
      : `${count} unique ${count === 1 ? "link" : "links"} · ${state.maxBulk} max per batch`;
    el.bulkCount.classList.toggle("is-over", over);
  }

  el.bulkInput?.addEventListener("input", () => {
    clearBanner();
    updateBulkCount();
  });

  el.bulkPasteBtn?.addEventListener("click", async () => {
    clearBanner();
    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        showBanner("Clipboard is empty. Copy one or more links first.", "warn");
        return;
      }
      const existing = el.bulkInput.value.trim();
      el.bulkInput.value = existing ? `${existing}\n${text.trim()}` : text.trim();
      updateBulkCount();
    } catch {
      showBanner("Clipboard access blocked. Paste your links directly into the box.", "warn");
      el.bulkInput.focus();
    }
  });

  // ---------------- Preview + Thumbnail + Caption ----------------
  async function fetchPreview(urlOverride, silentOnFail = false) {
    const url = (urlOverride || el.urlInput?.value || "").trim();
    if (!isValidPublicUrl(url)) {
      if (!silentOnFail) showBanner("Enter a valid public video link first.", "warn");
      return;
    }
    if (state.previewAbort) state.previewAbort.abort();
    state.previewAbort = new AbortController();
    const timer = setTimeout(() => state.previewAbort?.abort(), 22000);

    if (el.previewBox) el.previewBox.hidden = true;
    if (el.previewSkeleton) el.previewSkeleton.hidden = false;

    try {
      const res = await fetch(`${API_BASE}/api/preview`, {
        method: "POST",
        headers: headersWithAuth({ "Content-Type": "application/json" }),
        body: JSON.stringify({ url }),
        signal: state.previewAbort.signal,
      });
      if (!res.ok) throw new Error(await parseErrorMessage(res, "Could not load video preview."));
      const data = await res.json();
      state.lastPreview = { ...data, source_url: url };
      renderPreview(data);
    } catch (err) {
      if (err.name === "AbortError") return;
      if (!silentOnFail) {
        showBanner(`${err.message || "Preview unavailable."} You can still download directly.`, "warn");
      }
    } finally {
      clearTimeout(timer);
      if (el.previewSkeleton) el.previewSkeleton.hidden = true;
    }
  }

  function renderPreview(data) {
    if (!el.previewBox) return;
    el.previewTitle.textContent = data.title || "Untitled video";
    const platName = (PLATFORM_INFO[data.platform] || PLATFORM_INFO.other).label;
    const parts = [platName, data.uploader, formatDuration(data.duration)].filter(Boolean);
    el.previewMeta.textContent = parts.join(" · ");

    if (data.thumbnail) {
      el.previewThumb.src = data.thumbnail;
      el.previewThumb.alt = `Thumbnail for ${data.title || "video"}`;
      el.previewThumb.parentElement.hidden = false;
      el.saveThumbBtn.hidden = false;
      el.saveThumbBtn.href = `${API_BASE}/api/thumbnail?url=${encodeURIComponent(data.thumbnail)}`;
    } else {
      el.previewThumb.removeAttribute("src");
      el.previewThumb.parentElement.hidden = true;
      el.saveThumbBtn.hidden = true;
    }

    const caption = (data.caption || "").trim();
    const tags = Array.isArray(data.hashtags) ? data.hashtags : [];
    if (el.copyCaptionBtn) el.copyCaptionBtn.hidden = !caption;
    if (el.copyTagsBtn) el.copyTagsBtn.hidden = !tags.length;
    if (el.captionPreview) {
      el.captionPreview.textContent = caption;
      el.captionPreview.hidden = !caption;
    }
    if (el.liveChip) el.liveChip.hidden = !data.is_live;
    if (data.is_live) {
      if (el.modeLive) {
        setMode("live");
        setClipMode("from_now");
      } else {
        showBanner("This link is a live stream — use the Live / Clip page to record a chosen duration.", "warn");
      }
    }
    el.previewBox.hidden = false;
  }

  el.previewBtn?.addEventListener("click", () => {
    clearBanner();
    fetchPreview(null, false);
  });

  el.copyCaptionBtn?.addEventListener("click", async () => {
    const caption = state.lastPreview?.caption || "";
    if (!caption) return;
    try {
      await navigator.clipboard.writeText(caption);
      const orig = el.copyCaptionBtn.textContent;
      el.copyCaptionBtn.textContent = "Copied!";
      setTimeout(() => { el.copyCaptionBtn.textContent = orig; }, 1400);
    } catch {
      showBanner("Clipboard blocked — select the caption text below to copy.", "warn");
    }
  });

  el.copyTagsBtn?.addEventListener("click", async () => {
    const tags = (state.lastPreview?.hashtags || []).join(" ");
    if (!tags) return;
    try {
      await navigator.clipboard.writeText(tags);
      const orig = el.copyTagsBtn.textContent;
      el.copyTagsBtn.textContent = "Copied!";
      setTimeout(() => { el.copyTagsBtn.textContent = orig; }, 1400);
    } catch {
      showBanner("Clipboard blocked while copying hashtags.", "warn");
    }
  });

  // ---------------- Recent History (localStorage) ----------------
  function loadHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(raw) ? raw.slice(0, HISTORY_LIMIT) : [];
    } catch {
      return [];
    }
  }

  function saveHistoryItem(item) {
    const list = loadHistory().filter((h) => h.url !== item.url);
    list.unshift({ ...item, ts: Date.now() });
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
    } catch { /* ignore storage quota errors */ }
    renderHistory();
  }

  function renderHistory() {
    if (!el.historySection || !el.historyList) return;
    const items = loadHistory();
    if (!items.length) {
      el.historySection.hidden = true;
      return;
    }
    el.historyList.innerHTML = items
      .map((item, idx) => {
        const platLabel = (PLATFORM_INFO[item.platform] || PLATFORM_INFO.other).label;
        const when = new Date(item.ts || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const thumb = item.thumbnail
          ? `<img class="history-thumb" src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
          : `<div class="history-thumb" aria-hidden="true"></div>`;
        return `<li class="history-item">
          ${thumb}
          <div class="history-meta">
            <p class="history-title">${escapeHtml(item.title || item.url)}</p>
            <p class="history-sub">${escapeHtml(platLabel)} · ${escapeHtml((item.format || "MP4").toUpperCase())} · ${escapeHtml(when)}</p>
          </div>
          <button class="mini-btn" type="button" data-history-idx="${idx}">Use</button>
        </li>`;
      })
      .join("");
    el.historySection.hidden = false;
  }

  el.historyList?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-history-idx]");
    if (!btn) return;
    const item = loadHistory()[Number(btn.dataset.historyIdx)];
    if (!item) return;
    setMode("single");
    el.urlInput.value = item.url;
    updateUrlFeedback(item.url);
    window.scrollTo({ top: 0, behavior: "smooth" });
    fetchPreview(item.url, true);
  });

  el.clearHistoryBtn?.addEventListener("click", () => {
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
  });

  // ---------------- Job Engine (Fast Async + Real Progress) ----------------
  function setBusy(busy) {
    state.busy = busy;
    if (el.downloadBtn) el.downloadBtn.disabled = busy;
    if (el.bulkDownloadBtn) el.bulkDownloadBtn.disabled = busy;
    if (el.previewBtn) el.previewBtn.disabled = busy;
    if (el.copyLinksBtn) el.copyLinksBtn.disabled = busy;
    if (el.downloadBtnText) {
      el.downloadBtnText.textContent = busy
        ? "Working..."
        : state.mode === "live"
        ? "Download Clip / Stream"
        : state.format === "mp4"
        ? "Download Video"
        : `Download ${state.format.toUpperCase()}`;
    }
    if (el.bulkDownloadText) {
      el.bulkDownloadText.textContent = busy ? "Preparing ZIP..." : "Download All as ZIP";
    }
  }

  function showProgress(stageText, pct = 0, statsText = "", spinning = true) {
    if (!el.progressCard) return;
    el.progressCard.hidden = false;
    el.progressSpinner.hidden = !spinning;
    el.progressStage.textContent = stageText;
    el.progressStats.textContent = statsText;
    el.progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }

  function renderQueueItems(items) {
    if (!el.queueList) return;
    if (!Array.isArray(items) || !items.length) {
      el.queueList.hidden = true;
      el.queueList.innerHTML = "";
      return;
    }
    el.queueList.innerHTML = items
      .map((it) => {
        let cls = "queue-badge";
        let label = it.status;
        if (it.status === "done") { cls += " is-done"; label = "Done"; }
        else if (it.status === "error") { cls += " is-error"; label = "Failed"; }
        else if (["downloading", "extracting", "muxing"].includes(it.status)) {
          cls += " is-active";
          label = it.status === "downloading" && it.progress ? `${Math.round(it.progress)}%` : it.status;
        }
        return `<li class="queue-item">
          <div class="queue-item-top">
            <span class="queue-url">${escapeHtml(it.url)}</span>
            <span class="${cls} tabular">${escapeHtml(label)}</span>
          </div>
          ${it.error ? `<p class="queue-err">${escapeHtml(it.error)}</p>` : ""}
        </li>`;
      })
      .join("");
    el.queueList.hidden = false;
  }

  async function runDownloadJob(mode, urls) {
    clearBanner();
    if (el.directLinksBox) el.directLinksBox.hidden = true;
    renderQueueItems([]);

    if (state.turnstileEnabled && !state.ownerActive && !state.turnstileToken) {
      showBanner("Please wait a moment for the security check to complete, then try again.", "warn");
      return;
    }

    setBusy(true);
    showProgress("Starting job...", 3, "");

    const qualityVal = state.format === "mp4" ? (el.qualitySelect?.value || "best") : "audio";
    const body = {
      mode,
      urls,
      quality: qualityVal,
      fps: el.fpsSelect?.value || "source",
      audio_bitrate: el.bitrateSelect?.value || "192",
      audio_format: state.format === "m4a" ? "m4a" : "mp3",
      turnstile_token: state.ownerActive ? null : state.turnstileToken,
    };
    if (mode === "live") {
      body.clip_mode = state.clipMode;
      if (state.clipMode === "range") {
        body.start_time = (el.clipStart?.value || "").trim();
        body.end_time = (el.clipEnd?.value || "").trim();
      } else {
        body.duration_seconds = Math.max(5, Math.round(Number(el.liveDurationSec?.value || 60)));
      }
    }

    try {
      const createRes = await fetch(`${API_BASE}/api/jobs`, {
        method: "POST",
        headers: headersWithAuth({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      });
      if (!createRes.ok) {
        const msg = await parseErrorMessage(createRes, "Could not start download job.");
        if (createRes.status === 403) resetTurnstile();
        throw new Error(msg);
      }
      const { job_id: jobId } = await createRes.json();
      resetTurnstile();

      await pollJobUntilDone(jobId, mode, urls);
    } catch (err) {
      showBanner(err.message || "Download failed. Please try again.", "error");
      if (el.progressCard) el.progressCard.hidden = true;
    } finally {
      setBusy(false);
    }
  }

  async function pollJobUntilDone(jobId, mode, urls) {
    const start = Date.now();
    const maxMs = mode === "bulk" ? 25 * 60 * 1000 : 15 * 60 * 1000;

    while (Date.now() - start < maxMs) {
      await new Promise((r) => setTimeout(r, 900));
      let data;
      try {
        const res = await fetch(`${API_BASE}/api/jobs/${jobId}`, { cache: "no-store" });
        if (!res.ok) throw new Error(await parseErrorMessage(res, "Lost connection to download job."));
        data = await res.json();
      } catch (err) {
        throw err;
      }

      const stageMap = {
        queued: "Queued...",
        extracting: "Extracting stream...",
        downloading: "Downloading...",
        recording: "Recording live stream...",
        muxing: "Packaging file...",
        zipping: "Creating ZIP archive...",
        ready: "Ready — saving file...",
        error: "Failed",
      };
      const parts = [];
      if (Number.isFinite(data.progress) && data.progress > 0) parts.push(`${Math.round(data.progress)}%`);
      const spd = formatSpeed(data.speed_bps);
      if (spd) parts.push(spd);
      const eta = formatEta(data.eta_seconds);
      if (eta) parts.push(`ETA ${eta}`);
      showProgress(stageMap[data.status] || "Working...", data.progress || 5, parts.join(" · "), data.status !== "ready");
      if (mode === "bulk") renderQueueItems(data.items || []);

      if (data.status === "error") {
        throw new Error(data.error || "Download could not be completed.");
      }

      if (data.status === "ready" && data.download_url) {
        const sizeLabel = formatBytes(data.size_bytes);
        showProgress(
          "Download started!",
          100,
          sizeLabel ? `${sizeLabel}` : "Done",
          false
        );
        triggerNativeDownload(`${API_BASE}${data.download_url}`, data.filename || undefined);
        if (data.warning) showBanner(data.warning, "warn");
        if (mode === "single" || mode === "live") {
          const url = urls[0];
          saveHistoryItem({
            url,
            title: state.lastPreview?.source_url === url ? state.lastPreview.title : data.filename || url,
            thumbnail: state.lastPreview?.source_url === url ? state.lastPreview.thumbnail : null,
            platform: detectPlatform(url) || "other",
            format: state.format,
          });
        }
        return;
      }
    }
    throw new Error("Download timed out on server. Try a lower quality or shorter video.");
  }

  // Trigger single or live/clip download
  el.downloadBtn?.addEventListener("click", () => {
    const url = (el.urlInput?.value || "").trim();
    if (!isValidPublicUrl(url)) {
      updateUrlFeedback(url);
      showBanner("Paste a valid public video link before downloading.", "warn");
      el.urlInput?.focus();
      return;
    }
    if (state.mode === "live") {
      if (state.clipMode === "range") {
        const s = parseTimestampSec(el.clipStart?.value);
        const e = parseTimestampSec(el.clipEnd?.value);
        if (s === null || e === null || e <= s) {
          showBanner("Enter valid From and To times (e.g. 00:00 to 01:30).", "warn");
          return;
        }
      } else {
        const d = Number(el.liveDurationSec?.value || 0);
        if (!Number.isFinite(d) || d < 5) {
          showBanner("Enter a recording duration of at least 5 seconds.", "warn");
          return;
        }
      }
      runDownloadJob("live", [url]);
      return;
    }
    runDownloadJob("single", [url]);
  });

  el.urlInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      el.downloadBtn?.click();
    }
  });

  // Trigger bulk ZIP download
  el.bulkDownloadBtn?.addEventListener("click", () => {
    const urls = parseBulkUrls();
    if (!urls.length) {
      showBanner("Paste at least one video link into the bulk box.", "warn");
      el.bulkInput?.focus();
      return;
    }
    const invalidIdx = urls.findIndex((u) => !isValidPublicUrl(u));
    if (invalidIdx !== -1) {
      showBanner(`Link #${invalidIdx + 1} is not a valid public HTTP/HTTPS URL.`, "error");
      return;
    }
    if (!state.ownerActive && urls.length > state.maxBulk) {
      showBanner(`Standard access allows up to ${state.maxBulk} links per batch. Enter your owner key for unlimited batches.`, "warn");
      return;
    }
    runDownloadJob("bulk", urls);
  });

  // Copy all direct links
  el.copyLinksBtn?.addEventListener("click", async () => {
    clearBanner();
    const urls = parseBulkUrls();
    if (!urls.length) {
      showBanner("Paste at least one link first.", "warn");
      return;
    }
    if (!state.ownerActive && urls.length > state.maxBulk) {
      showBanner(`Standard access allows up to ${state.maxBulk} links per batch.`, "warn");
      return;
    }
    setBusy(true);
    showProgress("Resolving direct links...", 35, `${urls.length} links`, true);
    try {
      const res = await fetch(`${API_BASE}/api/bulk-links`, {
        method: "POST",
        headers: headersWithAuth({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          urls,
          quality: state.format === "mp4" ? (el.qualitySelect?.value || "best") : "audio",
          fps: el.fpsSelect?.value || "source",
          audio_format: state.format === "m4a" ? "m4a" : "mp3",
          turnstile_token: state.ownerActive ? null : state.turnstileToken,
        }),
      });
      if (!res.ok) throw new Error(await parseErrorMessage(res, "Could not resolve direct links."));
      const data = await res.json();
      const items = data.items || [];
      const good = items.filter((i) => i.ok && i.direct_url).map((i) => i.direct_url);
      renderQueueItems(
        items.map((i) => ({
          url: i.source_url,
          status: i.ok ? "done" : "error",
          error: i.error || null,
        }))
      );
      if (!good.length) throw new Error("No direct links could be extracted for these URLs.");
      const joined = good.join("\n");
      if (el.directLinksBox && el.directLinksText) {
        el.directLinksText.value = joined;
        el.directLinksBox.hidden = false;
      }
      try {
        await navigator.clipboard.writeText(joined);
        showBanner(`Copied ${good.length} direct link${good.length === 1 ? "" : "s"} to clipboard.`, "ok");
      } catch {
        showBanner(`Resolved ${good.length} direct link${good.length === 1 ? "" : "s"}. Copy them from the box below.`, "warn");
      }
      showProgress("Links ready", 100, `${good.length}/${items.length}`, false);
    } catch (err) {
      showBanner(err.message || "Could not extract direct links.", "error");
      if (el.progressCard) el.progressCard.hidden = true;
    } finally {
      setBusy(false);
    }
  });

  el.directLinksCopyBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(el.directLinksText.value);
      el.directLinksCopyBtn.textContent = "Copied!";
      setTimeout(() => { el.directLinksCopyBtn.textContent = "Copy all"; }, 1400);
    } catch {
      el.directLinksText.select();
    }
  });

  // ---------------- Web Share Target & Query Pre-fill ----------------
  function handleIncomingShareParams() {
    const params = new URLSearchParams(window.location.search);
    const shared = extractFirstUrl(params.get("url")) || extractFirstUrl(params.get("text"));
    if (shared && el.urlInput) {
      setMode("single");
      el.urlInput.value = shared;
      if (updateUrlFeedback(shared)) fetchPreview(shared, true);
    }
  }

  // ---------------- PWA Service Worker ----------------
  const basePath = (document.body.dataset.basePath || "").replace(/\/$/, "");
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(`${basePath}/sw.js`).catch(() => { /* ignore */ });
    });
  }

  // Init
  setMode(state.mode);
  setFormat(state.format);
  renderHistory();
  syncOwnerUI();
  loadConfig();
  if (state.ownerKey) verifyOwnerKey(state.ownerKey, true);
  handleIncomingShareParams();
})();
