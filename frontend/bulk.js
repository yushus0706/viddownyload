const API_BASE_URL = "https://viddownyload-be.onrender.com";
const MAX_STANDARD_LINKS = 3;

const form = document.querySelector("#bulk-form");
const urlsInput = document.querySelector("#video-urls");
const countLabel = document.querySelector("#bulk-count");
const pasteButton = document.querySelector("#paste-button");
const downloadButton = document.querySelector("#download-button");
const buttonLabel = document.querySelector(".button-label");
const alertBanner = document.querySelector("#alert");
const qualitySelect = document.querySelector("#quality");
const fpsSelect = document.querySelector("#fps");
const bitrateSelect = document.querySelector("#audio-bitrate");
const fpsSetting = document.querySelector("#fps-setting");
const bitrateSetting = document.querySelector("#bitrate-setting");
const ownerKeyInput = document.querySelector("#owner-key");
const progress = document.querySelector("#progress");
const progressMessage = document.querySelector("#progress-message");
const progressFill = document.querySelector("#progress-fill");

document.body.dataset.palette = localStorage.getItem("yyyclips-palette") || "1";
document.body.dataset.theme = localStorage.getItem("yyyclips-theme") || "dark";

function showError(message) {
  alertBanner.textContent = message;
  alertBanner.hidden = false;
}

function clearError() {
  alertBanner.textContent = "";
  alertBanner.hidden = true;
}

function linksFromInput() {
  return urlsInput.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
}

function validUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function updateCount() {
  const count = linksFromInput().length;
  countLabel.textContent = `${count} links · ${MAX_STANDARD_LINKS} max without owner key`;
  countLabel.classList.toggle("is-over-limit", count > MAX_STANDARD_LINKS && !ownerKeyInput.value.trim());
}

function updateAudioMode() {
  const audioOnly = qualitySelect.value === "audio";
  fpsSelect.disabled = audioOnly;
  bitrateSelect.disabled = audioOnly;
  fpsSetting.setAttribute("aria-disabled", String(audioOnly));
  bitrateSetting.setAttribute("aria-disabled", String(audioOnly));
}

function setBusy(isBusy) {
  downloadButton.disabled = isBusy;
  pasteButton.disabled = isBusy;
  urlsInput.disabled = isBusy;
  qualitySelect.disabled = isBusy;
  fpsSelect.disabled = isBusy || qualitySelect.value === "audio";
  bitrateSelect.disabled = isBusy || qualitySelect.value === "audio";
  ownerKeyInput.disabled = isBusy;
  buttonLabel.textContent = isBusy ? "Preparing your ZIP..." : "Download all as ZIP";
  progress.hidden = !isBusy;
}

async function responseError(response) {
  try {
    const payload = await response.json();
    if (typeof payload.detail === "string") return payload.detail;
  } catch { /* The server may return a non-JSON error page. */ }
  return "The batch could not be completed. Check the links and try again.";
}

urlsInput.addEventListener("input", updateCount);
ownerKeyInput.addEventListener("input", updateCount);
qualitySelect.addEventListener("change", updateAudioMode);
updateCount();
updateAudioMode();

pasteButton.addEventListener("click", async () => {
  clearError();
  try {
    const value = await navigator.clipboard.readText();
    if (!value) throw new Error("Your clipboard is empty.");
    urlsInput.value = `${urlsInput.value.trim()}${urlsInput.value.trim() ? "\n" : ""}${value.trim()}`;
    updateCount();
    urlsInput.focus();
  } catch {
    showError("Clipboard access was unavailable. Paste your links into the field instead.");
    urlsInput.focus();
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  const urls = linksFromInput();

  if (!urls.length) {
    showError("Paste at least one video link.");
    urlsInput.focus();
    return;
  }
  if (urls.length > MAX_STANDARD_LINKS && !ownerKeyInput.value.trim()) {
    showError(`Standard access supports up to ${MAX_STANDARD_LINKS} links per batch. Enter the owner key for a larger batch.`);
    urlsInput.focus();
    return;
  }
  const invalidIndex = urls.findIndex((url) => !validUrl(url));
  if (invalidIndex !== -1) {
    showError(`Link ${invalidIndex + 1} is not a valid HTTP or HTTPS address.`);
    urlsInput.focus();
    return;
  }

  setBusy(true);
  progressMessage.textContent = `Preparing ${urls.length} ${urls.length === 1 ? "download" : "downloads"}...`;
  progressFill.style.width = "12%";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30 * 60 * 1000);

  try {
    const headers = { "Content-Type": "application/json" };
    const ownerKey = ownerKeyInput.value.trim();
    if (ownerKey) headers["X-Owner-Key"] = ownerKey;

    const response = await fetch(`${API_BASE_URL}/api/bulk-download`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        urls,
        quality: qualitySelect.value,
        fps: fpsSelect.value,
        audio_bitrate: bitrateSelect.value,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await responseError(response));

    progressMessage.textContent = "Your ZIP is ready...";
    progressFill.style.width = "100%";
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "yyy-bulk-download.zip";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch (error) {
    if (error.name === "AbortError") {
      showError("The batch timed out. Please try again with fewer or shorter videos.");
    } else if (error instanceof TypeError) {
      showError("Could not connect to the download service. Please try again later.");
    } else {
      showError(error.message || "The batch could not be completed.");
    }
  } finally {
    clearTimeout(timeout);
    setBusy(false);
  }
});