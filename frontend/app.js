const API_BASE_URL = "https://viddownyload-be.onrender.com".replace(/\/$/, "");
const DONATION_FEATURE_ENABLED = false;

const form = document.querySelector("#download-form");
const urlInput = document.querySelector("#video-url");
const pasteButton = document.querySelector("#paste-button");
const qualitySelect = document.querySelector("#quality");
const fpsSelect = document.querySelector("#fps");
const bitrateSelect = document.querySelector("#audio-bitrate");
const fpsSetting = document.querySelector("#fps-setting");
const bitrateSetting = document.querySelector("#bitrate-setting");
const ownerKeyInput = document.querySelector("#owner-key");
const downloadButton = document.querySelector("#download-button");
const buttonLabel = document.querySelector(".button-label");
const alertBanner = document.querySelector("#alert");
const progress = document.querySelector("#progress");
const progressMessage = document.querySelector("#progress-message");
const progressFill = document.querySelector("#progress-fill");
const previewButton = document.querySelector("#preview-button");
const previewStatus = document.querySelector("#preview-status");
const previewCard = document.querySelector("#preview-card");
const previewThumbnail = document.querySelector("#preview-thumbnail");
const previewTitle = document.querySelector("#preview-title");
const previewMeta = document.querySelector("#preview-meta");
const supportPanel = document.querySelector("#support-panel");
const copyUpiButton = document.querySelector("#copy-upi-button");
const mysteryButton = document.querySelector("#mystery-button");
const easterEggMessage = document.querySelector("#easter-egg-message");

let progressTimer;
let easterEggClicks = 0;
let easterEggTimer;
let easterEggFadeTimer;
let isPreviewing = false;
let limitReached = false;

const appearanceMenu = document.querySelector("#appearance-menu");
const paletteButtons = [...document.querySelectorAll(".palette-option")];
const defaultPaletteButton = document.querySelector("#default-palette");
const themeButton = document.querySelector("#theme-button");
const themeIcon = document.querySelector("#theme-icon");
const themeLabel = document.querySelector("#theme-label");

function applyAppearance() {
  const savedPalette = localStorage.getItem("yyyclips-palette") || "1";
  const savedTheme = localStorage.getItem("yyyclips-theme") || "dark";

  document.body.dataset.palette = savedPalette;
  document.body.dataset.theme = savedTheme;
  paletteButtons.forEach((button) => {
    const selected = button.dataset.palette === savedPalette;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  const isDark = savedTheme === "dark";
  themeIcon.textContent = isDark ? "☾" : "☀";
  themeLabel.textContent = isDark ? "Dark mode" : "Light mode";
  themeButton.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} mode`);
}

paletteButtons.forEach((button) => {
  button.addEventListener("click", () => {
    localStorage.setItem("yyyclips-palette", button.dataset.palette);
    applyAppearance();
  });
});

defaultPaletteButton.addEventListener("click", () => {
  localStorage.setItem("yyyclips-palette", "1");
  localStorage.setItem("yyyclips-theme", "dark");
  applyAppearance();
});

themeButton.addEventListener("click", () => {
  const nextTheme = document.body.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("yyyclips-theme", nextTheme);
  applyAppearance();
});

document.addEventListener("click", (event) => {
  if (appearanceMenu.open && !appearanceMenu.contains(event.target)) appearanceMenu.open = false;
});

applyAppearance();

mysteryButton.addEventListener("click", () => {
  const messages = ["Shawty, you curious?", "Relax, lady."];
  clearTimeout(easterEggTimer);
  clearTimeout(easterEggFadeTimer);
  easterEggMessage.classList.remove("is-fading");
  easterEggMessage.textContent = messages[easterEggClicks % messages.length];
  easterEggMessage.hidden = false;
  easterEggClicks += 1;
  easterEggTimer = setTimeout(() => {
    easterEggMessage.classList.add("is-fading");
    easterEggFadeTimer = setTimeout(() => {
      easterEggMessage.hidden = true;
      easterEggMessage.classList.remove("is-fading");
    }, 180);
  }, 1200);
});

function showError(message) {
  alertBanner.textContent = message;
  alertBanner.hidden = false;
}

function clearError() {
  alertBanner.textContent = "";
  alertBanner.hidden = true;
}

function setBusy(isBusy) {
  const isLocked = isBusy || isPreviewing;
  downloadButton.disabled = isLocked || limitReached;
  previewButton.disabled = isLocked;
  pasteButton.disabled = isLocked;
  urlInput.disabled = isLocked;
  buttonLabel.textContent = isBusy ? "Preparing your download..." : limitReached ? "Daily limit reached" : "Download video";
  progress.hidden = !isBusy;
}

function validateUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function updateAudioMode() {
  const audioOnly = qualitySelect.value === "audio";
  fpsSelect.disabled = audioOnly;
  fpsSetting.setAttribute("aria-disabled", String(audioOnly));
  bitrateSelect.disabled = audioOnly;
  bitrateSetting.setAttribute("aria-disabled", String(audioOnly));
}

function filenameFromResponse(response, fallback) {
  const disposition = response.headers.get("content-disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { return fallback; }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] || fallback;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60).toString().padStart(2, "0");
  return hours
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${remainingSeconds}`
    : `${minutes}:${remainingSeconds}`;
}

function showPreview(preview) {
  previewTitle.textContent = preview.title || "Untitled video";
  previewMeta.textContent = [preview.uploader, formatDuration(preview.duration)].filter(Boolean).join(" · ");

  let thumbnailUrl;
  try {
    thumbnailUrl = new URL(preview.thumbnail);
  } catch { /* Some sources do not provide a thumbnail. */ }
  if (thumbnailUrl && ["http:", "https:"].includes(thumbnailUrl.protocol)) {
    previewThumbnail.src = thumbnailUrl.href;
    previewThumbnail.hidden = false;
    previewThumbnail.onerror = () => { previewThumbnail.hidden = true; };
  } else {
    previewThumbnail.removeAttribute("src");
    previewThumbnail.hidden = true;
  }

  previewStatus.hidden = true;
  previewCard.hidden = false;
  previewCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function responseError(response, fallback) {
  try {
    const payload = await response.json();
    if (typeof payload.detail === "string") return payload.detail;
  } catch { /* The server may return a non-JSON error page. */ }
  return fallback;
}

pasteButton.addEventListener("click", async () => {
  clearError();
  try {
    const value = await navigator.clipboard.readText();
    if (!value) throw new Error("Your clipboard is empty.");
    urlInput.value = value.trim();
    urlInput.focus();
  } catch {
    showError("Clipboard access was unavailable. Paste your video link into the field instead.");
    urlInput.focus();
  }
});

qualitySelect.addEventListener("change", updateAudioMode);
updateAudioMode();

previewButton.addEventListener("click", async () => {
  clearError();
  const url = urlInput.value.trim();
  if (!validateUrl(url)) {
    showError("Enter a valid video link beginning with http:// or https://.");
    urlInput.focus();
    return;
  }

  isPreviewing = true;
  setBusy(false);
  previewButton.textContent = "Loading preview...";
  previewStatus.textContent = "Checking the video link...";
  previewStatus.hidden = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);

  try {
    const response = await fetch(`${API_BASE_URL}/api/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(await responseError(response, "Could not load a preview for this link."));
    }
    showPreview(await response.json());
  } catch (error) {
    previewStatus.hidden = true;
    if (error.name === "AbortError") {
      showError("Preview timed out. You can still download the video directly.");
    } else if (error instanceof TypeError) {
      showError("Could not connect to the preview service. You can still download the video directly.");
    } else {
      showError(`${error.message || "Could not load a preview."} You can still download the video directly.`);
    }
  } finally {
    clearTimeout(timeout);
    isPreviewing = false;
    previewButton.textContent = "Preview";
    setBusy(false);
  }
});

copyUpiButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText("solutionpointindia9@okaxis");
    copyUpiButton.textContent = "Copied";
    setTimeout(() => { copyUpiButton.textContent = "Copy"; }, 1600);
  } catch {
    showError("Could not access the clipboard. Select the UPI ID and copy it manually.");
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();

  const url = urlInput.value.trim();
  if (!validateUrl(url)) {
    showError("Enter a valid video link beginning with http:// or https://.");
    urlInput.focus();
    return;
  }

  setBusy(true);
  let messageTimers = [];
  let timeout;
  let controller;

  try {
    const headers = { "Content-Type": "application/json" };
    const ownerKey = ownerKeyInput.value.trim();
    if (ownerKey) headers["X-Owner-Key"] = ownerKey;

    progressMessage.textContent = "Connecting...";
    progressFill.style.width = "12%";
    const messages = [
      [4500, "Preparing your video...", "44%"],
      [18000, "Still working...", "72%"],
      [60000, "Finishing up...", "88%"],
    ];
    progressTimer = setTimeout(() => {
      progressMessage.textContent = "Preparing your video...";
      progressFill.style.width = "34%";
    }, 1600);
    messageTimers = messages.map(([delay, message, width]) => setTimeout(() => {
      progressMessage.textContent = message;
      progressFill.style.width = width;
    }, delay));
    controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 20 * 60 * 1000);

    const response = await fetch(`${API_BASE_URL}/api/download`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        url,
        quality: qualitySelect.value,
        fps: fpsSelect.value,
        audio_bitrate: bitrateSelect.value,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await responseError(response, "The download could not be completed. Check the link and try again.");
      if (response.status === 429) {
        limitReached = true;
        setBusy(false);
        if (DONATION_FEATURE_ENABLED) {
          supportPanel.hidden = false;
          supportPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } else {
          showError(detail);
        }
        return;
      }
      throw new Error(detail);
    }

    progressMessage.textContent = "Preparing your download...";
    progressFill.style.width = "100%";
    const blob = await response.blob();
    const extension = qualitySelect.value === "audio" ? "mp3" : "mp4";
    const filename = filenameFromResponse(response, `yyy-download.${extension}`);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  } catch (error) {
    if (error.name === "AbortError") {
      showError("The request timed out. Please try again.");
    } else if (error instanceof TypeError) {
      showError("Could not connect. Please try again later.");
    } else {
      showError(error.message || "Something went wrong while preparing your download.");
    }
  } finally {
    if (timeout) clearTimeout(timeout);
    clearTimeout(progressTimer);
    messageTimers.forEach(clearTimeout);
    setBusy(false);
  }
});