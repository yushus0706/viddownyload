import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PAGES, SITE, UI_STRINGS } from "./pages.config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "../frontend");
const BASE = (SITE.basePath || "").replace(/\/$/, "");
const withBase = (p) => `${BASE}${p.startsWith("/") ? p : `/${p}`}`;
const absUrl = (p) => `${SITE.domain}${withBase(p)}`;
const OG_IMAGE = absUrl(SITE.ogImagePath || "/assets/og-image.png");
const ASSET_VER = "8";
const FONT_CSS_URL = "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=DM+Sans:wght@400;500;600;700&display=swap";
const BRAND_SVG = `<svg class="brand-mark" viewBox="0 0 64 64" width="30" height="30" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#0B1118"/><rect x="3" y="3" width="58" height="58" rx="13" fill="none" stroke="#253547" stroke-width="2"/><path d="M24 19.5v25l21-12.5-21-12.5Z" fill="#38BDF8"/><path d="M19 46h26" stroke="#F2F6FA" stroke-width="3.2" stroke-linecap="round"/></svg>`;

const esc = (str) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const ICONS = {
  paste: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/></svg>`,
  x: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  download: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0-5-5m5 5 5-5M5 20h14"/></svg>`,
  link: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.93"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 1 0 7.07 7.07L13 19.07"/></svg>`,
  layers: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/></svg>`,
  radio: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>`,
  key: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-3 3 3 3"/></svg>`,
  sunMoon: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>`,
  alert: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/></svg>`,
  check: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>`,
  image: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5L5 20"/></svg>`,
  copy: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  coffee: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 8h1a3 3 0 0 1 0 6h-1M3 8h14v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8Z"/><path d="M6 2v3m4-3v3m4-3v3"/></svg>`,
  shield: `<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>`,
};

function buildJsonLd(page) {
  const canonical = absUrl(page.path);
  const webApp = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: `${SITE.name} — ${page.h1}`,
    url: canonical,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    description: page.description,
    inLanguage: page.lang,
  };
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: f.a,
      },
    })),
  };
  return `<script type="application/ld+json">${JSON.stringify([webApp, faqSchema])}</script>`;
}

function renderPage(page, inlineCss) {
  const t = UI_STRINGS[page.lang] || UI_STRINGS.en;
  const canonical = absUrl(page.path);
  const isHomeFamily = page.path === "/" || page.path === "/hi/";
  const hreflangTags = isHomeFamily
    ? `\n    <link rel="alternate" hreflang="en" href="${absUrl("/")}">\n    <link rel="alternate" hreflang="hi" href="${absUrl("/hi/")}">\n    <link rel="alternate" hreflang="x-default" href="${absUrl("/")}">`
    : `\n    <link rel="alternate" hreflang="${page.lang}" href="${canonical}">`;

  const navLinks = [
    { href: "/", label: t.navHome },
    { href: "/instagram-video-downloader/", label: t.navIg },
    { href: "/youtube-video-downloader/", label: t.navYt },
    { href: "/youtube-to-mp3/", label: t.navMp3 },
    { href: "/live-stream-downloader/", label: t.navLive },
    { href: "/bulk-video-downloader/", label: t.navBulk },
  ]
    .map(
      (n) =>
        `<a href="${withBase(n.href)}"${page.path === n.href ? ' aria-current="page"' : ""}>${esc(n.label)}</a>`
    )
    .join("");

  const dirCards = PAGES.filter((p) => p.lang === "en" && p.path !== page.path)
    .map(
      (p) => `<a class="tool-link" href="${withBase(p.path)}"><strong>${esc(p.dirLabel)}</strong><span>${esc(p.dirSub)}</span></a>`
    )
    .join("\n          ");

  const stepsHtml = page.steps
    .map(
      (s, i) =>
        `<li><span class="step-num">0${i + 1}</span><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></li>`
    )
    .join("\n            ");

  const faqHtml = page.faqs
    .map(
      (f, i) =>
        `<details class="faq-item"${i === 0 ? " open" : ""}><summary>${esc(f.q)}</summary><div class="faq-answer">${esc(f.a)}</div></details>`
    )
    .join("\n          ");

  const introHtml = page.introParagraphs.map((p) => `<p>${esc(p)}</p>`).join("\n          ");
  const modes = Array.isArray(page.modes) && page.modes.length ? page.modes : ["single", "bulk"];
  const hasBulk = modes.includes("bulk");
  const hasLive = modes.includes("live");
  const modeMeta = {
    single: { id: "mode-single", icon: ICONS.link, label: t.modeSingle },
    bulk: { id: "mode-bulk", icon: ICONS.layers, label: t.modeBulk },
    live: { id: "mode-live", icon: ICONS.radio, label: t.modeLive },
  };
  const modeSwitchClass = modes.length === 3 ? "three" : modes.length === 2 ? "two" : "one";
  const modeSwitchHtml =
    modes.length > 1
      ? `<div class="mode-switch ${modeSwitchClass}" role="group" aria-label="Download mode">
            ${modes
              .map(
                (m) => `<button class="mode-btn" id="${modeMeta[m].id}" type="button" aria-pressed="${page.defaultMode === m ? "true" : "false"}">
              ${modeMeta[m].icon}<span>${esc(modeMeta[m].label)}</span>
            </button>`
              )
              .join("\n            ")}
          </div>`
      : "";
  const bulkPaneHtml = !hasBulk
    ? ""
    : `<div id="bulk-pane" class="field-group"${page.defaultMode === "bulk" ? "" : " hidden"}>
            <div class="field-header">
              <label class="field-label" for="bulk-urls">${esc(t.bulkLabel)}</label>
              <button class="mini-btn" id="bulk-paste-btn" type="button">${ICONS.paste}<span>${esc(t.bulkPaste)}</span></button>
            </div>
            <textarea class="bulk-textarea" id="bulk-urls" placeholder="${esc(t.bulkPlaceholder)}" spellcheck="false"></textarea>
            <div class="bulk-meta-row">
              <span class="bulk-count" id="bulk-count">0 unique links · 3 max per batch</span>
            </div>
          </div>`;
  const bulkActionsHtml = !hasBulk
    ? ""
    : `<div class="action-bar bulk" id="bulk-actions"${page.defaultMode === "bulk" ? "" : " hidden"}>
            <button class="btn-secondary" id="copy-links-btn" type="button">${ICONS.copy}<span>${esc(t.copyLinksBtn)}</span></button>
            <button class="btn-primary" id="bulk-download-btn" type="button">
              ${ICONS.download}<span id="bulk-download-text">${esc(t.bulkDownloadBtn)}</span>
            </button>
          </div>`;
  const livePaneHtml = !hasLive
    ? ""
    : `<div id="live-pane" class="live-pane"${page.defaultMode === "live" ? "" : " hidden"}>
            <div class="clip-submode" role="group" aria-label="Clip or record mode">
              <button class="sub-btn" id="clip-mode-range" type="button" aria-pressed="true">${esc(t.clipRange)}</button>
              <button class="sub-btn" id="clip-mode-now" type="button" aria-pressed="false">${esc(t.clipNow)}</button>
            </div>
            <div id="clip-range-fields" class="clip-grid">
              <div class="input-wrap">
                <label for="clip-start">${esc(t.fromLabel)}</label>
                <input id="clip-start" type="text" value="00:00" placeholder="00:00" inputmode="text" autocomplete="off">
              </div>
              <div class="input-wrap">
                <label for="clip-end">${esc(t.toLabel)}</label>
                <input id="clip-end" type="text" value="01:00" placeholder="01:00" inputmode="text" autocomplete="off">
              </div>
              <div class="preset-row">
                <button class="chip-btn" type="button" data-range="00:00,00:30">0:00–0:30</button>
                <button class="chip-btn" type="button" data-range="00:00,01:00">0:00–1:00</button>
                <button class="chip-btn" type="button" data-range="00:00,03:00">0:00–3:00</button>
                <button class="chip-btn" type="button" data-range="00:00,05:00">0:00–5:00</button>
                <span class="clip-length tabular" id="clip-length-label">Clip length: 1m 0s</span>
              </div>
            </div>
            <div id="clip-now-fields" class="clip-now-wrap" hidden>
              <div class="preset-row">
                <button class="chip-btn" type="button" data-dur="30">30s</button>
                <button class="chip-btn is-selected" type="button" data-dur="60">1m</button>
                <button class="chip-btn" type="button" data-dur="120">2m</button>
                <button class="chip-btn" type="button" data-dur="300">5m</button>
                <button class="chip-btn" type="button" data-dur="600">10m</button>
              </div>
              <div class="input-wrap">
                <label for="live-duration-sec">${esc(t.durationLabel)}</label>
                <input id="live-duration-sec" type="number" min="5" value="60" inputmode="numeric">
              </div>
            </div>
          </div>`;

  return `<!doctype html>
<html lang="${esc(page.lang)}" data-theme="dark">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#080b0f">
    <title>${esc(page.title)}</title>
    <meta name="description" content="${esc(page.description)}">
    <meta name="robots" content="index, follow">${SITE.googleSiteVerification && page.path === "/" ? `\n    <meta name="google-site-verification" content="${esc(SITE.googleSiteVerification)}">` : ""}
    <link rel="canonical" href="${canonical}">${hreflangTags}
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="${SITE.name}">
    <meta property="og:title" content="${esc(page.title)}">
    <meta property="og:description" content="${esc(page.description)}">
    <meta property="og:url" content="${canonical}">
    <meta property="og:image" content="${OG_IMAGE}">
    <meta property="og:locale" content="${page.lang === "hi" ? "hi_IN" : "en_US"}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${esc(page.title)}">
    <meta name="twitter:description" content="${esc(page.description)}">
    <meta name="twitter:image" content="${OG_IMAGE}">
    <link rel="icon" type="image/svg+xml" href="${withBase("/assets/favicon.svg")}">
    <link rel="apple-touch-icon" href="${withBase("/assets/icon-192.png")}">
    <link rel="manifest" href="${withBase("/manifest.json")}">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="preconnect" href="${SITE.apiBase}" crossorigin>
    <link rel="preload" as="style" href="${FONT_CSS_URL}" onload="this.onload=null;this.rel='stylesheet'">
    <noscript><link rel="stylesheet" href="${FONT_CSS_URL}"></noscript>
    <style>${inlineCss}</style>
    ${buildJsonLd(page)}
    <script src="${withBase("/assets/app.min.js")}?v=${ASSET_VER}" defer></script>
  </head>
  <body data-api-base="${SITE.apiBase}" data-base-path="${BASE}" data-default-mode="${esc(page.defaultMode)}" data-default-format="${esc(page.defaultFormat)}">
    <a class="sr-only" href="#main-tool">${esc(t.skip)}</a>
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="${withBase(page.lang === "hi" ? "/hi/" : "/")}" aria-label="yyyclips home">
          ${BRAND_SVG}
          <span>${SITE.name}</span>
        </a>
        <nav class="header-nav" aria-label="Primary">
          ${navLinks}
        </nav>
        <div class="header-actions">
          <button class="icon-btn" id="owner-toggle" type="button" aria-expanded="false" aria-controls="owner-drawer">
            ${ICONS.key}<span id="owner-btn-label">${esc(t.ownerBtn)}</span>
          </button>
          <button class="icon-btn" id="theme-toggle" type="button" aria-label="Switch to light mode" title="Light mode">
            ${ICONS.sunMoon}
          </button>
        </div>
      </div>
    </header>

    <main class="page-shell" id="main-tool">
      <section class="hero" aria-labelledby="page-h1">
        <div class="hero-head">
          <h1 id="page-h1">${esc(page.h1)}</h1>
          <p class="hero-lead">${esc(page.lead)}</p>
        </div>

        <section class="owner-drawer" id="owner-drawer" aria-label="${esc(t.ownerTitle)}" hidden>
          <div class="owner-drawer-head">
            <h2 class="owner-drawer-title">${esc(t.ownerTitle)}</h2>
            <span class="owner-status-pill" id="owner-status-pill">${esc(t.ownerStatus)}</span>
          </div>
          <div class="owner-row">
            <label class="sr-only" for="owner-key-input">${esc(t.ownerPlaceholder)}</label>
            <input id="owner-key-input" type="password" placeholder="${esc(t.ownerPlaceholder)}" autocomplete="off" spellcheck="false">
            <button class="mini-btn" id="owner-save-btn" type="button">${esc(t.ownerSave)}</button>
            <button class="mini-btn" id="owner-clear-btn" type="button">${esc(t.ownerClear)}</button>
            <button class="mini-btn" id="owner-stats-btn" type="button" hidden>${esc(t.ownerStats)}</button>
          </div>
          <div id="owner-stats-panel" hidden></div>
        </section>

        <section class="tool-card" aria-label="Video downloader tool">
          ${modeSwitchHtml}

          <div id="single-pane" class="field-group"${page.defaultMode === "bulk" ? " hidden" : ""}>
            <label class="field-label" for="video-url">${esc(t.urlLabel)}</label>
            <div class="url-box" id="url-box">
              <input id="video-url" type="url" inputmode="url" placeholder="${esc(page.placeholder)}" autocomplete="off" spellcheck="false">
              <button class="url-clear-btn" id="clear-url-btn" type="button" aria-label="${esc(t.clear)}" hidden>${ICONS.x}</button>
              <button class="paste-btn" id="paste-btn" type="button">${ICONS.paste}<span>${esc(t.paste)}</span></button>
            </div>
            <div class="detect-row" id="detect-row" aria-live="polite">
              <span class="platform-chip" id="platform-chip" hidden>${ICONS.check}<span id="platform-text"></span></span>
              <span class="live-chip" id="live-chip" hidden>LIVE</span>
              <span class="validation-msg" id="validation-msg"></span>
            </div>
          </div>

          ${livePaneHtml}

          ${bulkPaneHtml}

          <div class="format-pills" role="group" aria-label="Output format">
            <button class="pill-btn" id="fmt-mp4" type="button" aria-pressed="${page.defaultFormat === "mp4" ? "true" : "false"}">${esc(t.fmtMp4)}</button>
            <button class="pill-btn" id="fmt-mp3" type="button" aria-pressed="${page.defaultFormat === "mp3" ? "true" : "false"}">${esc(t.fmtMp3)}</button>
            <button class="pill-btn" id="fmt-m4a" type="button" aria-pressed="${page.defaultFormat === "m4a" ? "true" : "false"}">${esc(t.fmtM4a)}</button>
          </div>

          <div class="settings-row ${page.defaultFormat === "mp4" ? "" : "one"}" id="settings-row">
            <div class="select-wrap" id="quality-wrap"${page.defaultFormat === "mp4" ? "" : " hidden"}>
              <label for="quality-select">${esc(t.qualityLabel)}</label>
              <select id="quality-select">
                <option value="best">Best available</option>
                <option value="2160">2160p · 4K</option>
                <option value="1440">1440p · 2K</option>
                <option value="1080">1080p · HD</option>
                <option value="720">720p · HD</option>
                <option value="480">480p</option>
                <option value="360">360p</option>
              </select>
            </div>
            <div class="select-wrap" id="fps-wrap"${page.defaultFormat === "mp4" ? "" : " hidden"}>
              <label for="fps-select">${esc(t.fpsLabel)}</label>
              <select id="fps-select">
                <option value="source">Auto FPS</option>
                <option value="60">60 FPS max</option>
                <option value="30">30 FPS max</option>
                <option value="24">24 FPS max</option>
              </select>
            </div>
            <div class="select-wrap" id="bitrate-wrap"${page.defaultFormat === "mp4" ? " hidden" : ""}>
              <label for="bitrate-select">${esc(t.bitrateLabel)}</label>
              <select id="bitrate-select">
                <option value="320">320 kbps</option>
                <option value="256">256 kbps</option>
                <option value="192" selected>192 kbps</option>
                <option value="128">128 kbps</option>
                <option value="96">96 kbps</option>
              </select>
            </div>
          </div>

          <div class="preview-box" id="preview-skeleton" aria-hidden="true" hidden>
            <div class="preview-layout">
              <div class="skeleton sk-thumb"></div>
              <div>
                <div class="skeleton sk-line"></div>
                <div class="skeleton sk-line short"></div>
                <div class="skeleton sk-btn"></div>
                <div class="skeleton sk-btn"></div>
              </div>
            </div>
          </div>

          <article class="preview-box" id="preview-box" aria-live="polite" hidden>
            <div class="preview-layout">
              <div class="preview-thumb-wrap">
                <img id="preview-thumb" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="Video thumbnail" loading="eager" decoding="async" referrerpolicy="no-referrer">
              </div>
              <div class="preview-info">
                <h2 class="preview-title" id="preview-title"></h2>
                <p class="preview-meta" id="preview-meta"></p>
                <div class="preview-actions">
                  <a class="mini-btn" id="save-thumb-btn" href="#" download rel="noopener">${ICONS.image}<span>${esc(t.saveThumb)}</span></a>
                  <button class="mini-btn" id="copy-caption-btn" type="button" hidden>${ICONS.copy}<span>${esc(t.copyCaption)}</span></button>
                  <button class="mini-btn" id="copy-tags-btn" type="button" hidden>${esc(t.copyTags)}</button>
                </div>
              </div>
            </div>
            <p class="caption-preview" id="caption-preview" hidden></p>
          </article>

          <div class="banner banner-error" id="alert-banner" role="alert" hidden>
            ${ICONS.alert}<span id="alert-text"></span>
          </div>

          <div class="turnstile-slot" id="turnstile-slot" hidden></div>

          <div class="action-bar" id="single-actions"${page.defaultMode === "bulk" ? " hidden" : ""}>
            <button class="btn-secondary" id="preview-btn" type="button">${esc(t.previewBtn)}</button>
            <button class="btn-primary" id="download-btn" type="button">
              ${ICONS.download}<span id="download-btn-text">${esc(page.defaultMode === "live" ? t.liveDownloadBtn : t.downloadBtn)}</span>
            </button>
          </div>

          ${bulkActionsHtml}

          <section class="progress-card" id="progress-card" aria-live="polite" hidden>
            <div class="progress-top">
              <span class="progress-label"><span class="spinner" id="progress-spinner" aria-hidden="true"></span><span id="progress-stage">Starting...</span></span>
              <span class="progress-stats" id="progress-stats"></span>
            </div>
            <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
            <ul class="queue-list" id="queue-list" hidden></ul>
          </section>

          <div class="direct-links-box" id="direct-links-box" hidden>
            <div class="field-header">
              <span class="field-label">${esc(t.directLinksTitle)}</span>
              <button class="mini-btn" id="direct-links-copy-btn" type="button">${esc(t.copyAll)}</button>
            </div>
            <textarea id="direct-links-text" readonly aria-label="${esc(t.directLinksTitle)}"></textarea>
          </div>

          <p class="quota-line" id="quota-line">Standard limit: 5 downloads per IP / 24h · Bulk up to 3 links</p>
          <p class="trust-line">${ICONS.shield}<span>${esc(t.trustLine)}</span></p>
        </section>
      </section>

      <section class="history-section" id="history-section" aria-labelledby="history-heading" hidden>
        <div class="section-head">
          <h2 id="history-heading">${esc(t.historyTitle)}</h2>
          <button class="text-action" id="clear-history-btn" type="button">${esc(t.clearHistory)}</button>
        </div>
        <ul class="history-list" id="history-list"></ul>
      </section>

      <div class="seo-content">
        <section class="seo-block" aria-labelledby="how-heading">
          <h2 id="how-heading">${esc(t.howHeading)}</h2>
          <ol class="steps-list">
            ${stepsHtml}
          </ol>
        </section>

        <section class="seo-block" aria-labelledby="intro-heading">
          <h2 id="intro-heading">${esc(page.introHeading)}</h2>
          ${introHtml}
        </section>

        <section class="seo-block" aria-labelledby="faq-heading">
          <h2 id="faq-heading">${esc(t.faqHeading)}</h2>
          <div class="faq-list">
          ${faqHtml}
          </div>
        </section>

        <section class="seo-block" aria-labelledby="tools-heading">
          <h2 id="tools-heading">${esc(t.toolsHeading)}</h2>
          <div class="tools-directory">
          ${dirCards}
          </div>
        </section>
      </div>
    </main>

    <footer class="site-footer">
      <div class="footer-top">
        <div class="footer-links">
          <a href="${withBase("/")}">English</a>
          <a href="${withBase("/hi/")}" hreflang="hi">हिन्दी</a>
          <a href="${withBase("/live-stream-downloader/")}">Live / Clip</a>
          <a href="${withBase("/bulk-video-downloader/")}">Bulk ZIP</a>
          <a href="${withBase("/youtube-to-mp3/")}">MP3 / M4A</a>
          <a href="${withBase("/lite/")}">Old phones (Lite)</a>
          <a href="${SITE.instagramUrl}" target="_blank" rel="noopener noreferrer">@yyyashas</a>
        </div>
        <a class="support-pill" href="${SITE.buyMeACoffeeUrl}" target="_blank" rel="noopener noreferrer">
          ${ICONS.coffee}<span>${esc(t.supportLabel)}</span>
        </a>
      </div>
      <p class="footer-note">${esc(t.footerNote)} © ${new Date().getUTCFullYear()} ${SITE.name}.</p>
    </footer>
  </body>
</html>
`;
}

function buildLitePage() {
  const canonical = absUrl("/lite/");
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Why doesn't the normal downloader work on iPhone 6 / iOS 12?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "iOS 12.5.8 Safari does not support newer JavaScript syntax, has no built-in Safari Downloads manager (added in iOS 13), and cannot hardware-decode VP9/AV1 video. This Lite page uses ES5 JavaScript, classic CSS, and requests H.264/AAC MP4 at up to 720p.",
        },
      },
      {
        "@type": "Question",
        name: "How do I save the video on iPhone 6 (iOS 12.5.8)?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "After fetching, tap Open Video and use Share > Save to Files, or open this page inside Documents by Readdle (free browser with a download manager) and tap Download File.",
        },
      },
    ],
  };
  const webAppSchema = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: `${SITE.name} Lite — Old Phone Video Downloader`,
    url: canonical,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "iOS 9+, Android 5+, Any",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    description: "Lightweight video downloader for older phones including iPhone 6 / iOS 12.5.8 Safari. One unified link bar for YouTube, Instagram, X, Pinterest, TikTok, and more.",
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0a0e14">
  <title>${SITE.name} Lite — Video Downloader for iPhone 6, iOS 12 &amp; Old Phones</title>
  <meta name="description" content="Lightweight unified video downloader built for iPhone 6 (iOS 12.5.8 Safari) and older Android browsers. One link bar for YouTube, Instagram, X, Pinterest, TikTok, and more.">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${SITE.name} Lite — Old Phone Video Downloader">
  <meta property="og:description" content="One link bar, ES5-safe, H.264/AAC MP4 output for iPhone 6 / iOS 12.5.8 Safari and older phones.">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${OG_IMAGE}">
  <link rel="icon" type="image/svg+xml" href="${withBase("/assets/favicon.svg")}">
  <link rel="apple-touch-icon" href="${withBase("/assets/icon-192.png")}">
  <script type="application/ld+json">${JSON.stringify([webAppSchema, faqSchema])}</script>
  <style>
    * { -webkit-box-sizing: border-box; box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background-color: #0a0e14;
      color: #edf3f8;
      font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
      font-size: 16px;
      line-height: 1.5;
      -webkit-text-size-adjust: 100%;
    }
    a { color: #38bdf8; }
    .topbar {
      border-bottom: 1px solid #222e3d;
      background-color: #0d131b;
      padding: 12px 16px;
    }
    .topbar-inner {
      max-width: 560px;
      margin: 0 auto;
    }
    .brand {
      color: #edf3f8;
      font-weight: 700;
      font-size: 18px;
      text-decoration: none;
      vertical-align: middle;
    }
    .badge {
      display: inline-block;
      margin-left: 8px;
      padding: 2px 7px;
      border: 1px solid #2b455d;
      border-radius: 4px;
      background-color: #122233;
      color: #7dd3fc;
      font-size: 11px;
      font-weight: 700;
      vertical-align: middle;
    }
    .full-link {
      float: right;
      font-size: 13px;
      color: #9cb0c4;
      text-decoration: none;
      padding-top: 3px;
    }
    .clear { clear: both; }
    .wrap {
      max-width: 560px;
      margin: 0 auto;
      padding: 22px 16px 40px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 26px;
      line-height: 1.2;
      color: #ffffff;
    }
    .lead {
      margin: 0 0 18px;
      color: #9cb0c4;
      font-size: 15px;
    }
    .card {
      background-color: #121821;
      border: 1px solid #263344;
      border-radius: 12px;
      padding: 16px;
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      color: #b7c6d6;
      margin-bottom: 6px;
    }
    .url-input, .owner-input {
      display: block;
      width: 100%;
      height: 48px;
      padding: 0 12px;
      border: 1px solid #35475e;
      border-radius: 8px;
      background-color: #080c11;
      color: #edf3f8;
      font-size: 16px;
      -webkit-appearance: none;
      appearance: none;
    }
    .url-input:focus, .owner-input:focus {
      outline: none;
      border-color: #38bdf8;
    }
    .fmt-row {
      margin: 12px 0;
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
    }
    .fmt-cell {
      width: 50%;
      padding: 0;
    }
    .fmt-cell-left { padding-right: 4px; }
    .fmt-cell-right { padding-left: 4px; }
    .fmt-btn {
      display: block;
      width: 100%;
      height: 44px;
      border: 1px solid #2c3b4f;
      border-radius: 8px;
      background-color: #17202b;
      color: #b7c6d6;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      -webkit-appearance: none;
      appearance: none;
    }
    .fmt-btn.active {
      border-color: #38bdf8;
      background-color: #102a3c;
      color: #ffffff;
    }
    .primary-btn {
      display: block;
      width: 100%;
      height: 50px;
      margin-top: 4px;
      border: 0;
      border-radius: 10px;
      background-color: #38bdf8;
      color: #06131d;
      font-size: 16px;
      font-weight: 700;
      text-align: center;
      line-height: 50px;
      text-decoration: none;
      cursor: pointer;
      -webkit-appearance: none;
      appearance: none;
    }
    .primary-btn:disabled {
      opacity: 0.6;
      cursor: default;
    }
    .secondary-btn {
      display: block;
      width: 100%;
      height: 46px;
      margin-top: 10px;
      border: 1px solid #38bdf8;
      border-radius: 10px;
      background-color: #10212e;
      color: #e6f4fd;
      font-size: 15px;
      font-weight: 700;
      text-align: center;
      line-height: 44px;
      text-decoration: none;
    }
    .reset-btn {
      display: inline-block;
      margin-top: 12px;
      padding: 8px 14px;
      border: 1px solid #2e3e52;
      border-radius: 6px;
      background-color: #17202b;
      color: #b7c6d6;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .status-box {
      margin-top: 14px;
      padding: 12px;
      border: 1px solid #2a394c;
      border-radius: 8px;
      background-color: #0b1017;
      font-size: 14px;
    }
    .status-err {
      border-color: #7c2d2d;
      background-color: #241114;
      color: #ffb4ab;
    }
    .status-ok {
      border-color: #1f5c47;
      background-color: #0d211b;
      color: #d7f7ea;
    }
    .bar-bg {
      height: 8px;
      margin-top: 8px;
      background-color: #1d2938;
      border-radius: 4px;
      overflow: hidden;
    }
    .bar-fill {
      height: 8px;
      width: 0%;
      background-color: #38bdf8;
      border-radius: 4px;
    }
    .result-box {
      margin-top: 14px;
      padding: 14px;
      border: 1px solid #215946;
      border-radius: 10px;
      background-color: #0e1e1a;
    }
    .result-title {
      margin: 0 0 10px;
      font-size: 15px;
      font-weight: 700;
      color: #d7f7ea;
      word-break: break-word;
    }
    .ios-tip {
      margin: 12px 0 0;
      padding: 10px 12px;
      border: 1px solid #2a394c;
      border-radius: 8px;
      background-color: #101822;
      color: #b7c6d6;
      font-size: 13px;
      line-height: 1.45;
    }
    .ios-tip strong { color: #edf3f8; }
    .owner-toggle {
      display: inline-block;
      margin-top: 12px;
      padding: 0;
      border: 0;
      background: transparent;
      color: #8ba0b5;
      font-size: 13px;
      text-decoration: underline;
      cursor: pointer;
    }
    .owner-box {
      margin-top: 10px;
      padding: 12px;
      border: 1px solid #263344;
      border-radius: 8px;
      background-color: #0d131b;
    }
    .owner-actions {
      margin-top: 8px;
    }
    .small-btn {
      padding: 8px 14px;
      margin-right: 6px;
      border: 1px solid #35475e;
      border-radius: 6px;
      background-color: #17202b;
      color: #edf3f8;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .owner-state {
      display: inline-block;
      margin-top: 6px;
      font-size: 12px;
      color: #9cb0c4;
    }
    .owner-state.on { color: #34d399; font-weight: 700; }
    .trust {
      margin: 14px 0 0;
      padding-top: 12px;
      border-top: 1px solid #222e3d;
      color: #9cb0c4;
      font-size: 12px;
      text-align: center;
    }
    .help {
      margin-top: 24px;
      padding: 14px 16px;
      border: 1px solid #222e3d;
      border-radius: 10px;
      background-color: #10161e;
    }
    .help h2 {
      margin: 0 0 8px;
      font-size: 16px;
      color: #ffffff;
    }
    .help ol {
      margin: 0;
      padding-left: 20px;
      color: #b7c6d6;
      font-size: 14px;
    }
    .help li { margin-bottom: 6px; }
    .footer {
      margin-top: 28px;
      padding-top: 16px;
      border-top: 1px solid #222e3d;
      color: #8499ae;
      font-size: 12px;
      text-align: center;
    }
    .footer a { color: #9cb0c4; }
    .hide { display: none; }
  </style>
</head>
<body>
  <div class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="${withBase("/lite/")}">${SITE.name}</a><span class="badge">LITE</span>
      <a class="full-link" href="${withBase("/")}">Full site</a>
      <div class="clear"></div>
    </div>
  </div>

  <div class="wrap">
    <h1>Simple video downloader</h1>
    <p class="lead">One link bar for YouTube, Instagram, X, Pinterest, TikTok, Facebook, Reddit, and more. Built for iPhone 6 (iOS 12.5.8 Safari) and older phones.</p>

    <div class="card">
      <form id="lite-form" action="#" novalidate>
        <label for="lite-url">Paste any public video link</label>
        <input id="lite-url" class="url-input" type="url" placeholder="https://..." autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">

        <table class="fmt-row" role="presentation">
          <tr>
            <td class="fmt-cell fmt-cell-left">
              <button type="button" id="fmt-mp4" class="fmt-btn active">Video MP4 (H.264)</button>
            </td>
            <td class="fmt-cell fmt-cell-right">
              <button type="button" id="fmt-mp3" class="fmt-btn">Audio MP3</button>
            </td>
          </tr>
        </table>

        <button type="submit" id="get-btn" class="primary-btn">Get Video</button>
      </form>

      <div id="status-box" class="status-box hide">
        <div id="status-text">Working...</div>
        <div class="bar-bg" id="bar-bg"><div id="bar-fill" class="bar-fill"></div></div>
      </div>

      <div id="result-box" class="result-box hide">
        <p id="result-title" class="result-title">Your file is ready</p>
        <a id="download-link" class="primary-btn" href="#">Download File</a>
        <a id="open-link" class="secondary-btn" href="#">Open Video (iOS 12 Save)</a>
        <div class="ios-tip" id="ios-tip">
          <strong>On iPhone 6 / iOS 12.5.8 Safari:</strong> Safari 12 has no built-in Downloads folder.
          Tap <strong>Open Video</strong>, then tap the <strong>Share</strong> icon and choose <strong>Save to Files</strong>.
          To save straight to your phone/Camera Roll, open this page in the free <strong>Documents by Readdle</strong> browser and tap <strong>Download File</strong>.
        </div>
        <button type="button" id="reset-btn" class="reset-btn">Download another link</button>
      </div>

      <div>
        <button type="button" id="owner-toggle" class="owner-toggle">Owner key</button>
        <div id="owner-box" class="owner-box hide">
          <label for="owner-key-input">Owner key (unlimited downloads)</label>
          <input id="owner-key-input" class="owner-input" type="password" placeholder="Enter owner key" autocomplete="off" autocorrect="off" autocapitalize="none">
          <div class="owner-actions">
            <button type="button" id="owner-save" class="small-btn">Activate</button>
            <button type="button" id="owner-clear" class="small-btn">Remove</button>
          </div>
          <span id="owner-state" class="owner-state">Standard limit: 5 downloads per IP / 24h</span>
        </div>
      </div>

      <p class="trust">Private &amp; safe · No login, no tracking, no popups. MP4s use H.264 + AAC (up to 720p) for smooth playback on older phones.</p>
    </div>

    <div class="help">
      <h2>How to save on iPhone 6 (iOS 12.5.8)</h2>
      <ol>
        <li>Tap the link box above and choose <strong>Paste</strong>.</li>
        <li>Tap <strong>Get Video</strong> and wait for it to reach 100%.</li>
        <li>Tap <strong>Open Video</strong> (then <strong>Share &rarr; Save to Files</strong>), or use <strong>Documents by Readdle</strong> and tap <strong>Download File</strong>.</li>
      </ol>
    </div>

    <div class="footer">
      <p><a href="${withBase("/")}">Full modern site</a> · <a href="${SITE.buyMeACoffeeUrl}" target="_blank" rel="noopener">Support on Buy Me a Coffee</a></p>
      <p>Only download public videos you own or have permission to save. &copy; ${new Date().getUTCFullYear()} ${SITE.name}</p>
    </div>
  </div>

  <script>
  (function () {
    var API_BASE = ${JSON.stringify(SITE.apiBase)}.replace(/\\/$/, "");
    var OWNER_KEY_NAME = "yyyclips_owner_key";
    var selectedFormat = "mp4";
    var pollTimer = null;
    var activeXhr = null;
    var isBusy = false;

    var form = document.getElementById("lite-form");
    var urlInput = document.getElementById("lite-url");
    var btnMp4 = document.getElementById("fmt-mp4");
    var btnMp3 = document.getElementById("fmt-mp3");
    var getBtn = document.getElementById("get-btn");
    var statusBox = document.getElementById("status-box");
    var statusText = document.getElementById("status-text");
    var barBg = document.getElementById("bar-bg");
    var barFill = document.getElementById("bar-fill");
    var resultBox = document.getElementById("result-box");
    var resultTitle = document.getElementById("result-title");
    var downloadLink = document.getElementById("download-link");
    var openLink = document.getElementById("open-link");
    var iosTip = document.getElementById("ios-tip");
    var resetBtn = document.getElementById("reset-btn");
    var ownerToggle = document.getElementById("owner-toggle");
    var ownerBox = document.getElementById("owner-box");
    var ownerInput = document.getElementById("owner-key-input");
    var ownerSave = document.getElementById("owner-save");
    var ownerClear = document.getElementById("owner-clear");
    var ownerState = document.getElementById("owner-state");

    function readStoredKey() {
      try { return window.localStorage.getItem(OWNER_KEY_NAME) || ""; } catch (e) { return ""; }
    }
    function writeStoredKey(val) {
      try {
        if (val) window.localStorage.setItem(OWNER_KEY_NAME, val);
        else window.localStorage.removeItem(OWNER_KEY_NAME);
      } catch (e) {}
    }

    var ownerKey = readStoredKey();
    if (ownerKey) {
      ownerInput.value = ownerKey;
      ownerState.className = "owner-state on";
      ownerState.innerHTML = "Owner key saved (bypasses daily limit)";
    }

    function addClass(el, cls) {
      if (el.className.indexOf(cls) === -1) el.className = (el.className ? el.className + " " : "") + cls;
    }
    function removeClass(el, cls) {
      el.className = el.className.replace(new RegExp("(^|\\\\s)" + cls + "(\\\\s|$)", "g"), " ").replace(/^\\s+|\\s+$/g, "");
    }
    function show(el) { removeClass(el, "hide"); }
    function hide(el) { addClass(el, "hide"); }

    function setFormat(fmt) {
      selectedFormat = fmt === "mp3" ? "mp3" : "mp4";
      if (selectedFormat === "mp4") {
        addClass(btnMp4, "active");
        removeClass(btnMp3, "active");
        getBtn.innerHTML = "Get Video";
      } else {
        addClass(btnMp3, "active");
        removeClass(btnMp4, "active");
        getBtn.innerHTML = "Get MP3 Audio";
      }
    }

    function setStatus(msg, pct, isErr, isOk) {
      statusBox.className = "status-box" + (isErr ? " status-err" : isOk ? " status-ok" : "");
      statusText.innerHTML = escapeText(msg);
      if (typeof pct === "number" && !isErr) {
        show(barBg);
        barFill.style.width = Math.max(0, Math.min(100, pct)) + "%";
      } else {
        hide(barBg);
      }
      show(statusBox);
    }

    function escapeText(s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function isValidUrl(val) {
      return /^https?:\\/\\/[^\\s]+\\.[^\\s]+/i.test(val);
    }

    function formatSize(bytes) {
      if (!bytes || bytes <= 0) return "";
      if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
      return Math.round(bytes / 1024) + " KB";
    }

    function setBusy(busy) {
      isBusy = busy;
      getBtn.disabled = busy;
      urlInput.disabled = busy;
      if (!busy) getBtn.innerHTML = selectedFormat === "mp3" ? "Get MP3 Audio" : "Get Video";
      else getBtn.innerHTML = "Working...";
    }

    function stopPolling() {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      if (activeXhr) { try { activeXhr.abort(); } catch (e) {} activeXhr = null; }
    }

    function parseJsonSafe(txt) {
      try { return JSON.parse(txt); } catch (e) { return null; }
    }

    function pollJob(jobId, startedAt) {
      if (new Date().getTime() - startedAt > 15 * 60 * 1000) {
        setBusy(false);
        setStatus("Timed out waiting for the server. Try a shorter video.", null, true, false);
        return;
      }
      var xhr = new XMLHttpRequest();
      activeXhr = xhr;
      xhr.open("GET", API_BASE + "/api/jobs/" + encodeURIComponent(jobId) + "?_t=" + new Date().getTime(), true);
      xhr.timeout = 25000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        activeXhr = null;
        if (xhr.status < 200 || xhr.status >= 300) {
          var errData = parseJsonSafe(xhr.responseText);
          setBusy(false);
          setStatus((errData && errData.detail) ? errData.detail : "Lost connection to server. Please try again.", null, true, false);
          return;
        }
        var data = parseJsonSafe(xhr.responseText);
        if (!data) {
          pollTimer = setTimeout(function () { pollJob(jobId, startedAt); }, 1500);
          return;
        }
        var pct = typeof data.progress === "number" ? Math.round(data.progress) : 5;
        if (data.status === "error") {
          setBusy(false);
          setStatus(data.error || "Could not download this video.", null, true, false);
          return;
        }
        if (data.status === "ready" && data.download_url) {
          setBusy(false);
          hide(statusBox);
          var fileUrl = API_BASE + data.download_url;
          var sizeTxt = formatSize(data.size_bytes);
          resultTitle.innerHTML = escapeText((data.filename || "Your file") + (sizeTxt ? " (" + sizeTxt + ")" : ""));
          downloadLink.href = fileUrl;
          downloadLink.innerHTML = selectedFormat === "mp3" ? "Download MP3 File" : "Download MP4 File";
          openLink.href = fileUrl + "?inline=1";
          openLink.innerHTML = selectedFormat === "mp3" ? "Open Audio (iOS 12 Save)" : "Open Video (iOS 12 Save)";
          if (selectedFormat === "mp3") hide(iosTip);
          else show(iosTip);
          show(resultBox);
          return;
        }
        var label = "Preparing video... " + pct + "%";
        if (data.status === "extracting") label = "Reading link... " + pct + "%";
        else if (data.status === "downloading") label = "Downloading on server... " + pct + "%";
        else if (data.status === "muxing") label = "Formatting for phone... " + pct + "%";
        setStatus(label, pct, false, false);
        pollTimer = setTimeout(function () { pollJob(jobId, startedAt); }, 1200);
      };
      xhr.ontimeout = function () {
        activeXhr = null;
        pollTimer = setTimeout(function () { pollJob(jobId, startedAt); }, 1500);
      };
      xhr.onerror = function () {
        activeXhr = null;
        setBusy(false);
        setStatus("Network error while checking status. Check your connection and retry.", null, true, false);
      };
      xhr.send(null);
    }

    function startDownload(ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (isBusy) return false;
      var raw = (urlInput.value || "").replace(/^\\s+|\\s+$/g, "");
      if (!isValidUrl(raw)) {
        setStatus("Paste a valid public video link starting with https://", null, true, false);
        urlInput.focus();
        return false;
      }

      stopPolling();
      hide(resultBox);
      setBusy(true);
      setStatus("Connecting to server (may take ~30s if sleeping)...", 4, false, false);

      var payload = {
        mode: "single",
        urls: [raw],
        quality: selectedFormat === "mp3" ? "audio" : "720",
        fps: "30",
        audio_bitrate: "192",
        audio_format: "mp3",
        legacy_ios: true
      };

      var xhr = new XMLHttpRequest();
      activeXhr = xhr;
      xhr.open("POST", API_BASE + "/api/jobs", true);
      xhr.setRequestHeader("Content-Type", "application/json");
      if (ownerKey) xhr.setRequestHeader("X-Owner-Key", ownerKey);
      xhr.timeout = 90000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        activeXhr = null;
        var resData = parseJsonSafe(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300 || !resData || !resData.job_id) {
          setBusy(false);
          var msg = (resData && resData.detail) ? resData.detail : "Could not start download. Please try again.";
          setStatus(msg, null, true, false);
          return;
        }
        setStatus("Link accepted. Reading video...", 6, false, false);
        pollJob(resData.job_id, new Date().getTime());
      };
      xhr.ontimeout = function () {
        activeXhr = null;
        setBusy(false);
        setStatus("Server took too long to wake up. Please tap Get Video again.", null, true, false);
      };
      xhr.onerror = function () {
        activeXhr = null;
        setBusy(false);
        setStatus("Could not reach the server. Check your internet connection.", null, true, false);
      };
      xhr.send(JSON.stringify(payload));
      return false;
    }

    btnMp4.onclick = function () { setFormat("mp4"); };
    btnMp3.onclick = function () { setFormat("mp3"); };
    form.onsubmit = startDownload;
    resetBtn.onclick = function () {
      stopPolling();
      hide(resultBox);
      hide(statusBox);
      urlInput.value = "";
      urlInput.focus();
    };
    ownerToggle.onclick = function () {
      if (ownerBox.className.indexOf("hide") !== -1) show(ownerBox);
      else hide(ownerBox);
    };
    ownerSave.onclick = function () {
      var val = (ownerInput.value || "").replace(/^\\s+|\\s+$/g, "");
      if (!val) {
        ownerState.className = "owner-state";
        ownerState.innerHTML = "Enter a key first.";
        return;
      }
      ownerKey = val;
      writeStoredKey(val);
      ownerState.className = "owner-state on";
      ownerState.innerHTML = "Checking key...";
      var xhr = new XMLHttpRequest();
      xhr.open("GET", API_BASE + "/api/owner/verify?_t=" + new Date().getTime(), true);
      xhr.setRequestHeader("X-Owner-Key", val);
      xhr.timeout = 30000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          ownerState.className = "owner-state on";
          ownerState.innerHTML = "Owner mode active (unlimited)";
        } else if (xhr.status === 401) {
          ownerKey = "";
          writeStoredKey("");
          ownerState.className = "owner-state";
          ownerState.innerHTML = "Invalid owner key.";
        } else {
          ownerState.className = "owner-state";
          ownerState.innerHTML = "Key saved locally (server unreachable right now).";
        }
      };
      xhr.send(null);
    };
    ownerClear.onclick = function () {
      ownerKey = "";
      writeStoredKey("");
      ownerInput.value = "";
      ownerState.className = "owner-state";
      ownerState.innerHTML = "Standard limit: 5 downloads per IP / 24h";
    };
  })();
  </script>
</body>
</html>
`;
}

function buildSitemap() {
  const entries = [
    ...PAGES.map((p) => ({ path: p.path, changefreq: p.changefreq, priority: p.priority })),
    { path: "/lite/", changefreq: "monthly", priority: "0.7" },
  ];
  const urls = entries
    .map(
      (p) => `  <url>
    <loc>${absUrl(p.path)}</loc>
    <lastmod>${SITE.lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function buildRobots() {
  return `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${absUrl("/sitemap.xml")}
`;
}

function buildManifest() {
  return JSON.stringify(
    {
      name: `${SITE.name} — Video & Audio Downloader`,
      short_name: SITE.name,
      description: "Fast video and audio downloader for YouTube, Instagram, X, Pinterest, TikTok, Facebook, Reddit, Vimeo, Twitch, and bulk or live clips.",
      start_url: withBase("/?source=pwa"),
      scope: withBase("/"),
      display: "standalone",
      orientation: "portrait-primary",
      background_color: "#080B0F",
      theme_color: "#080B0F",
      categories: ["utilities", "multimedia", "productivity"],
      icons: [
        { src: withBase("/assets/icon-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
        { src: withBase("/assets/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
        { src: withBase("/assets/icon-maskable.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      share_target: {
        action: withBase("/?share=1"),
        method: "GET",
        params: { title: "title", text: "text", url: "url" },
      },
      shortcuts: [
        {
          name: "Bulk Downloader",
          short_name: "Bulk",
          url: withBase("/bulk-video-downloader/"),
          icons: [{ src: withBase("/assets/icon-192.png"), sizes: "192x192" }],
        },
        {
          name: "YouTube to MP3",
          short_name: "MP3",
          url: withBase("/youtube-to-mp3/"),
          icons: [{ src: withBase("/assets/icon-192.png"), sizes: "192x192" }],
        },
      ],
    },
    null,
    2
  ) + "\n";
}

function buildServiceWorker() {
  const staticAssets = [
    withBase("/"),
    `${withBase("/assets/app.min.js")}?v=${ASSET_VER}`,
    withBase("/assets/icon-192.png"),
    withBase("/manifest.json"),
  ];
  return `const CACHE_VERSION = "yyyclips-v${ASSET_VER}";
const HOME_URL = ${JSON.stringify(withBase("/"))};
const STATIC_ASSETS = ${JSON.stringify(staticAssets, null, 2)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;

  if (request.mode === "navigate" || request.headers.get("accept")?.includes("text/html")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match(HOME_URL)))
    );
    return;
  }

  // Stale-while-revalidate for static assets so updates arrive without hard refreshes.
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
`;
}

function buildLegacyBulkRedirect() {
  const target = withBase("/bulk-video-downloader/");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Bulk Video Downloader — yyyclips</title>
    <meta http-equiv="refresh" content="0; url=${target}">
    <link rel="canonical" href="${absUrl("/bulk-video-downloader/")}">
  </head>
  <body>
    <p>Redirecting to <a href="${target}">Bulk Video Downloader</a>...</p>
  </body>
</html>
`;
}

async function main() {
  const inlineCss = (await readFile(path.join(OUT_DIR, "assets/app.min.css"), "utf8")).trim();
  for (const page of PAGES) {
    const dest = path.join(OUT_DIR, page.outFile);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, renderPage(page, inlineCss), "utf8");
  }
  await mkdir(path.join(OUT_DIR, "lite"), { recursive: true });
  await writeFile(path.join(OUT_DIR, "lite/index.html"), buildLitePage(), "utf8");
  await writeFile(path.join(OUT_DIR, "sitemap.xml"), buildSitemap(), "utf8");
  await writeFile(path.join(OUT_DIR, "robots.txt"), buildRobots(), "utf8");
  await writeFile(path.join(OUT_DIR, "manifest.json"), buildManifest(), "utf8");
  await writeFile(path.join(OUT_DIR, "sw.js"), buildServiceWorker(), "utf8");
  await writeFile(path.join(OUT_DIR, "bulk.html"), buildLegacyBulkRedirect(), "utf8");
  console.log(`Generated ${PAGES.length} SEO pages + /lite/, sitemap.xml, robots.txt, manifest.json, sw.js, and bulk.html for ${absUrl("/")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
