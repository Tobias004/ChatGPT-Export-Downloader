"use strict";

const t = (key, substitutions) => browser.i18n.getMessage(key, substitutions);
const locale = browser.i18n.getUILanguage();

function localizePage() {
  document.documentElement.lang = t("ui_language");
  for (const node of document.querySelectorAll("[data-i18n]")) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  }
  for (const node of document.querySelectorAll("[data-i18n-label]")) {
    node.setAttribute("aria-label", t(node.dataset.i18nLabel));
  }
}

localizePage();

const element = id => document.getElementById(id);
const linkInput = element("export-link");
const numbers = new Intl.NumberFormat(locale);
const failures = {
  "unsupported-link": t("error_unsupported_link"),
  "resolve-failed": t("error_resolve_failed"),
  "redirect-target": t("error_redirect_target"),
  "link-expired": t("error_link_expired"),
  "range-ignored": t("error_range_ignored"),
  "content-range": t("error_content_range"),
  "identity": t("error_identity"),
  "no-validator": t("error_no_validator"),
  "resume-no-validator": t("error_resume_no_validator"),
  "response-format": t("error_response_format"),
  "block-length": t("error_block_length"),
  "response-headers": t("error_response_headers"),
  "retry-http": t("error_retry_http"),
  "retry-network": t("error_retry_network"),
  "retry-short-block": t("error_retry_short_block"),
  "network": t("error_network"),
  "tls": t("error_tls"),
  "http-error": t("error_http_error"),
  "invalid-zip": t("error_invalid_zip"),
  "target-name": t("error_target_name"),
  "target-directory": t("error_target_directory"),
  "target-exists": t("error_target_exists"),
  "target-lock": t("error_target_lock"),
  "checkpoint": t("error_checkpoint"),
  "rename": t("error_rename"),
  "cookies": t("error_cookies"),
  "native-missing": t("error_native_missing"),
  "native-disconnected": t("error_native_disconnected"),
  "native-host": t("error_native_host"),
  "prerequisites": t("error_prerequisites"),
  "protocol": t("error_protocol"),
  "local-error": t("error_local_error")
};
const messages = {
  idle: t("phase_idle"),
  ready: t("phase_ready"),
  resolving: t("phase_resolving"),
  starting: t("phase_starting"),
  running: t("phase_running"),
  verifying: t("phase_verifying"),
  pausing: t("phase_pausing"),
  cancelling: t("phase_cancelling"),
  paused: t("phase_paused"),
  cancelled: t("phase_cancelled"),
  done: t("phase_done")
};
let renderedGeneration = -1;
let downloadState = null;
let displayedHostStatus = "";

function renderHost(state, busy) {
  const { host, installerStatus, uninstallStatus, uninstalling } = state;
  const ready = host.status === "ready";
  const offer = ["unavailable", "incompatible"].includes(host.status);
  if (host.status !== displayedHostStatus && host.status !== "checking") {
    element("host-details").open = !ready || uninstalling || Boolean(uninstallStatus);
    displayedHostStatus = host.status;
  }
  const descriptions = {
    checking: t("host_checking"),
    ready: host.version ? t("host_ready_version", host.version) : t("host_ready"),
    unavailable: t("host_unavailable"),
    incompatible: t("host_incompatible"),
    maintenance: t("host_maintenance")
  };
  const notices = {
    downloading: t("notice_downloading"),
    failed: t("notice_failed"),
    saved: t("notice_saved"),
    launched: ready ? t("notice_launched") : "",
    busy: t("notice_busy"),
    legacy: t("notice_legacy"),
    uninstallFailed: t("notice_uninstall_failed")
  };
  const notice = uninstallStatus ? notices[uninstallStatus === "failed" ? "uninstallFailed" : uninstallStatus] :
    notices[installerStatus] || (ready && !host.canUninstall ? notices.legacy :
      host.status === "unavailable" ? t("notice_previous_install") : "");
  element("host-status").textContent = descriptions[host.status];
  element("host-notice").textContent = notice || "";
  element("host-notice").hidden = !notice;
  const install = element("host-install");
  install.hidden = !offer;
  install.disabled = busy || uninstalling || installerStatus === "downloading";
  install.textContent = host.status === "incompatible" ? t("host_update") : t("host_install");
  const uninstall = element("host-uninstall");
  uninstall.hidden = !(ready && host.canUninstall);
  uninstall.disabled = busy || uninstalling;
  element("host-check").disabled = host.status === "checking";
  element("target").hidden = !ready && !busy;
  element("status").hidden = !ready && !busy;
}

function formatSpeed(value) {
  if (!value) return "—";
  if (value >= 1024 * 1024) return (value / (1024 * 1024)).toLocaleString(locale, { maximumFractionDigits: 1 }) + " MiB/s";
  return numbers.format(Math.max(1, Math.round(value / 1024))) + " KiB/s";
}

function duration(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const remaining = Math.ceil(seconds);
  if (remaining < 60) return remaining + " s";
  if (remaining < 3600) return Math.floor(remaining / 60) + " min " + remaining % 60 + " s";
  return Math.floor(remaining / 3600) + " h " + Math.floor(remaining / 60) % 60 + " min";
}

function render(state) {
  downloadState = state;
  const reported = state.phase === "error" ? failures[state.code] || t("error_generic") :
    messages[state.phase] || "";
  const status = element("status");
  if (status.textContent !== reported) status.textContent = reported;
  status.classList.toggle("error", state.phase === "error");

  if (renderedGeneration !== state.generation) {
    for (const key of ["directory", "filename"]) {
      if (renderedGeneration < 0 || document.activeElement !== element(key)) element(key).value = state[key];
    }
    renderedGeneration = state.generation;
  }

  const busy = ["resolving", "starting", "running", "verifying", "pausing", "cancelling"].includes(state.phase);
  const cancellable = ["starting", "running", "verifying"].includes(state.phase);
  renderHost(state, busy);
  linkInput.disabled = busy;
  element("directory").disabled = busy;
  element("filename").disabled = busy;
  updateStartButton();
  element("pause").disabled = !cancellable;
  element("cancel").disabled = !cancellable && state.phase !== "resolving" && !(!busy && state.canStart);
  element("log").disabled = !state.hasLog;

  const percent = state.total ? Math.min(100, 100 * state.bytes / state.total) : 0;
  element("percent").textContent = numbers.format(Math.floor(percent)) + " %";
  if (!state.total && ["starting", "running"].includes(state.phase)) element("progress").removeAttribute("value");
  else element("progress").value = percent;
  element("bytes").textContent = t("byte_count", numbers.format(state.bytes) +
    (state.total ? " / " + numbers.format(state.total) : ""));
  element("speed").textContent = formatSpeed(state.speed);
  element("eta").textContent = state.total && state.speed && state.phase === "running" ?
    duration(Math.max(0, state.total - state.bytes) / state.speed) : "—";
}

function updateStartButton() {
  const hasInput = Boolean(linkInput.value.trim());
  const button = element("start");
  button.disabled = !downloadState || downloadState.host.status !== "ready" || downloadState.uninstalling ||
    linkInput.disabled || !(downloadState.canStart || hasInput);
  button.textContent = !hasInput && downloadState?.canStart &&
    (downloadState.phase === "paused" || downloadState.committed > 0) ? t("button_resume") : t("button_start");
}

function send(message) {
  return browser.runtime.sendMessage(message).catch(() => {
    const status = element("status");
    status.textContent = t("error_request");
    status.classList.add("error");
  });
}

linkInput.addEventListener("input", updateStartButton);

element("target").addEventListener("submit", async event => {
  event.preventDefault();
  const message = { type: "start", directory: element("directory").value, filename: element("filename").value };
  const link = linkInput.value.trim();
  if (link) {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    message.link = link;
    message.storeId = tab?.cookieStoreId;
    message.windowId = tab?.windowId;
  }
  if (await send(message) && link && linkInput.value.trim() === link) {
    linkInput.value = "";
    updateStartButton();
  }
});

element("pause").addEventListener("click", () => { void send({ type: "pause" }); });
element("cancel").addEventListener("click", () => { void send({ type: "cancel" }); });
element("host-check").addEventListener("click", () => { void send({ type: "host-check" }); });
element("host-install").addEventListener("click", () => { void send({ type: "host-install" }); });
element("host-uninstall").addEventListener("click", () => {
  if (window.confirm(t("confirm_uninstall"))) {
    void send({ type: "host-uninstall" });
  }
});
element("log").addEventListener("click", async () => {
  const data = await send({ type: "diagnostic-log" });
  if (!data) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = t("diagnostic_filename");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

browser.runtime.onMessage.addListener(message => {
  if (message && message.type === "export-state") render(message.state);
});

void send({ type: "view" }).then(state => { if (state) render(state); });
