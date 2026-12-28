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
const ASSET_VER = "7";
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

function buildSitemap() {
  const urls = PAGES.map(
    (p) => `  <url>
    <loc>${absUrl(p.path)}</loc>
    <lastmod>${SITE.lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
  ).join("\n");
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
  await writeFile(path.join(OUT_DIR, "sitemap.xml"), buildSitemap(), "utf8");
  await writeFile(path.join(OUT_DIR, "robots.txt"), buildRobots(), "utf8");
  await writeFile(path.join(OUT_DIR, "manifest.json"), buildManifest(), "utf8");
  await writeFile(path.join(OUT_DIR, "sw.js"), buildServiceWorker(), "utf8");
  await writeFile(path.join(OUT_DIR, "bulk.html"), buildLegacyBulkRedirect(), "utf8");
  console.log(`Generated ${PAGES.length} SEO pages, sitemap.xml, robots.txt, manifest.json, sw.js, and bulk.html for ${absUrl("/")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
