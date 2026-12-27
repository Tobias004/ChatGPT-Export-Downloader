"use strict";

const hostName = "local.chatgpt_export_downloader";
const pageUrl = browser.runtime.getURL("download.html");
const menuId = "download-chatgpt-export";
const active = new Set(["resolving", "starting", "running", "verifying", "pausing", "cancelling"]);
const initialTarget = { directory: "", filename: browser.i18n.getMessage("default_filename") };
let target = initialTarget;
let selected = null;
let port = null;
let resolution = null;
let generation = 0;
let state = { phase: "idle", code: "", bytes: 0, committed: 0, total: 0, speed: 0 };
let sample = null;
let log = [];
const preferencesReady = browser.storage.local.get("target").then(saved => {
  if (saved.target) target = { ...initialTarget, ...saved.target };
}).catch(() => {});

browser.menus.create({
  id: menuId,
  title: browser.i18n.getMessage("menu_download"),
  contexts: ["link"],
  targetUrlPatterns: ExportPolicy.menuPatterns
}, () => { void browser.runtime.lastError; });

browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== menuId) return;
  await preferencesReady;
  if (!active.has(state.phase)) {
    selectLink(info.linkUrl, tab?.cookieStoreId, tab?.windowId);
    generation++;
    publish();
  }
  if (tab && tab.incognito) {
    const opened = await browser.tabs.create({ url: pageUrl, windowId: tab.windowId }).catch(() => null);
    if (!opened && browser.browserAction.openPopup) browser.browserAction.openPopup().catch(() => {});
  } else {
    await browser.tabs.create({ url: pageUrl, ...(tab ? { windowId: tab.windowId } : {}) }).catch(() => {});
  }
});

function selectLink(link, storeId, windowId) {
  const resolve = ExportPolicy.isExportPage(link);
  const code = !resolve && !ExportPolicy.exportUrl(link) ? "unsupported-link" :
    typeof storeId !== "string" || !storeId ? "cookies" : "";
  selected = code ? null : { url: link, storeId, windowId, resolve };
  log = [];
  sample = null;
  state = { phase: code ? "error" : "ready", code, bytes: 0, committed: 0, total: 0, speed: 0 };
}

function snapshot() {
  return { ...state, directory: target.directory, filename: target.filename,
    canStart: Boolean(selected), generation, hasLog: log.length > 0, host, installerStatus,
    uninstallStatus, uninstalling };
}

function publish() {
  browser.runtime.sendMessage({ type: "export-state", state: snapshot() }).catch(() => {});
  const badge = state.total && active.has(state.phase) ?
    Math.min(100, Math.floor(100 * state.bytes / state.total)) + "%" : "";
  browser.browserAction.setBadgeText({ text: badge }).catch(() => {});
}

function safeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function record(message) {
  const known = new Set(["version", "http", "validated", "retry-http", "retry-network",
    "retry-short-block", "response-headers", "metadata-cleanup", "error", "done", "paused", "cancelled"]);
  if (!known.has(message.code)) return;
  const entry = { code: message.code };
  for (const field of ["status", "curl", "bytes", "attempt", "hop"]) {
    if (safeInteger(message[field]) !== undefined) entry[field] = message[field];
  }
  if (typeof message.range === "string" && /^[0-9]{1,19}-[0-9]{1,19}$/.test(message.range)) entry.range = message.range;
  if (typeof message.reason === "string" && /^[a-z-]{1,40}$/.test(message.reason)) entry.reason = message.reason;
  if (typeof message.version === "string" && /^[0-9]+\.[0-9]+\.[0-9]+$/.test(message.version)) entry.version = message.version;
  log.push(entry);
  if (log.length > 5000) log.shift();
}

function updateProgress(message) {
  const bytes = safeInteger(message.bytes);
  const total = safeInteger(message.total);
  if (bytes === undefined || total === undefined) return;
  const now = performance.now();
  if (!sample || bytes < sample.bytes) {
    sample = { bytes, now };
    state.speed = 0;
  } else if (bytes > sample.bytes && now > sample.now) {
    const recent = (bytes - sample.bytes) * 1000 / (now - sample.now);
    state.speed = state.speed ? (state.speed * 0.65 + recent * 0.35) : recent;
    sample = { bytes, now };
  }
  state.bytes = bytes;
  state.total = total;
  if (message.type !== "transfer") state.committed = bytes;
}

async function sendCookies(connection, message, job) {
  const url = ExportPolicy.exportUrl(message.url, message.redirect === true);
  let reply = { type: "cookies", requestId: message.requestId, ok: false, cookie: "" };
  if (url && safeInteger(message.requestId) !== undefined && job && connection === port) {
    try {
      const cookies = await browser.cookies.getAll({ url: url.href, storeId: job.storeId, firstPartyDomain: null });
      const cookie = ExportPolicy.cookieHeader(cookies, url);
      if (cookie.length <= 32768) reply = { ...reply, ok: true, cookie };
    } catch {
      // Firefox cookie API errors can include the requested URL.
    }
  }
  if (connection === port) {
    try { connection.postMessage(reply); } catch { /* The port closed while resolving cookies. */ }
  }
}

function finish(connection, phase, code = "") {
  if (connection !== port) return;
  if (phase !== "done") state.bytes = state.committed;
  state = { ...state, phase, code, speed: 0 };
  if (phase === "done" || phase === "cancelled") selected = null;
  sample = null;
  port = null;
  if (connection) connection.disconnect();
  publish();
}

async function start(directory, filename) {
  if (!selected || active.has(state.phase)) return;
  directory = typeof directory === "string" ? directory.trim() : "";
  filename = typeof filename === "string" ? filename.trim() : "";
  target = { directory, filename };
  generation++;
  state = { ...state, phase: selected.resolve ? "resolving" : "starting", code: "", speed: 0 };
  sample = null;
  let job = selected;
  publish();
  if (!directory || !filename) {
    finish(port, "error", directory ? "target-name" : "target-directory");
    return;
  }
  browser.storage.local.set({ target }).catch(() => {});
  if (job.resolve) {
    const controller = new AbortController();
    resolution = controller;
    try {
      const url = await resolveExport(job, controller.signal);
      if (controller.signal.aborted) {
        finish(null, "cancelled");
        return;
      }
      job = selected = { ...job, url, resolve: false };
    } catch {
      if (controller.signal.aborted) finish(null, "cancelled");
      else finish(null, "error", "resolve-failed");
      return;
    } finally {
      resolution = null;
    }
    state.phase = "starting";
    publish();
  }
  try {
    const connection = browser.runtime.connectNative(hostName);
    port = connection;
    connection.onMessage.addListener(message => {
      if (connection !== port || !message) return;
      if (message.type === "cookies") {
        void sendCookies(connection, message, job);
      } else if (message.type === "diagnostic") {
        record(message);
      } else if (message.type === "error") {
        updateProgress(message);
        const code = typeof message.code === "string" && /^[a-z-]{1,40}$/.test(message.code) ?
          message.code : "native-host";
        record({ code: "error", reason: code });
        finish(connection, "error", code);
      } else if (["done", "paused", "cancelled"].includes(message.type)) {
        updateProgress(message);
        record({ code: message.type, bytes: state.committed });
        finish(connection, message.type);
      } else if (["progress", "transfer", "verifying"].includes(message.type) &&
          !["pausing", "cancelling"].includes(state.phase)) {
        state.phase = message.type === "verifying" ? "verifying" : "running";
        updateProgress(message);
        publish();
      }
    });
    connection.onDisconnect.addListener(() => {
      if (connection !== port) return;
      const code = state.phase === "starting" ? "native-missing" : "native-disconnected";
      record({ code: "error", reason: code });
      finish(connection, "error", code);
    });
    connection.postMessage({ type: "start", url: job.url, directory, filename, userAgent: navigator.userAgent });
  } catch {
    record({ code: "error", reason: "native-missing" });
    finish(port, "error", "native-missing");
  }
}

function stop(type) {
  if (resolution) {
    if (type === "cancel") {
      state.phase = "cancelling";
      resolution.abort();
      publish();
    }
    return;
  }
  if (!port) {
    if (type === "cancel" && selected) finish(null, "cancelled");
    return;
  }
  if (!["starting", "running", "verifying"].includes(state.phase)) return;
  state.phase = type === "pause" ? "pausing" : "cancelling";
  publish();
  try { port.postMessage({ type }); }
  catch { finish(port, "error", "native-disconnected"); }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id || sender.url !== pageUrl || !message) return undefined;
  switch (message.type) {
    case "view":
      return preferencesReady.then(() => {
        if (!uninstalling) void checkHost();
        return snapshot();
      });
    case "host-check":
      return preferencesReady.then(() => checkHost());
    case "host-install":
      return downloadInstaller();
    case "host-uninstall":
      return uninstallHost();
    case "start":
      return preferencesReady.then(async () => {
        if (active.has(state.phase) || uninstalling || host.status !== "ready") return false;
        if (message.link !== undefined) {
          selectLink(message.link, message.storeId, message.windowId);
          if (!selected) publish();
        }
        if (!selected) return false;
        await start(message.directory, message.filename);
        return true;
      });
    case "pause":
    case "cancel":
      stop(message.type);
      return Promise.resolve();
    case "diagnostic-log":
      return Promise.resolve({ version: browser.runtime.getManifest().version, events: log });
    default:
      return undefined;
  }
});
