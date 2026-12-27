"use strict";

const installerUrl = "https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe";
let host = { status: "checking" };
let probe = null;
let installerId = null;
let installerStatus = "";
let uninstallStatus = "";
let uninstalling = false;

function hostRequest(type) {
  return new Promise((resolve, reject) => {
    const connection = browser.runtime.connectNative(hostName);
    let settled = false;
    const timeout = setTimeout(() => finish(), 5000);
    function finish(reply) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { connection.disconnect(); } catch { /* Firefox may have closed the port already. */ }
      if (reply) resolve(reply);
      else reject(new Error());
    }
    connection.onMessage.addListener(finish);
    connection.onDisconnect.addListener(() => finish());
    try { connection.postMessage({ type }); }
    catch { finish(); }
  });
}

function checkHost() {
  if (probe) return probe;
  host = { ...host, status: "checking" };
  publish();
  probe = hostRequest("hello").then(reply => {
    if (reply.type === "maintenance") {
      host = { status: "maintenance" };
      return;
    }
    if (reply.type !== "hello") throw new Error();
    const version = typeof reply.version === "string" && /^\d+\.\d+\.\d+$/.test(reply.version) ?
      reply.version : "";
    // The host bundled with extension 1.2.0 supports the current download protocol.
    const compatible = reply.protocol === 1 || (reply.protocol === undefined && version === "1.1.0");
    host = { status: compatible ? "ready" : "incompatible", version, canUninstall: reply.canUninstall === true };
    if (compatible && typeof reply.directory === "string" && !target.directory) {
      target = { ...target, directory: reply.directory };
      generation++;
    }
    if (compatible && installerStatus === "saved") installerStatus = "";
  }).catch(() => {
    host = { status: "unavailable" };
  }).finally(() => {
    probe = null;
    publish();
  });
  return probe;
}

function trackInstaller(state) {
  if (state !== "complete" && state !== "interrupted") return;
  installerId = null;
  installerStatus = state === "complete" ? "saved" : "failed";
  publish();
}

browser.downloads.onChanged.addListener(change => {
  if (change.id === installerId) trackInstaller(change.state?.current);
});

async function downloadInstaller() {
  if (active.has(state.phase) || uninstalling || installerStatus === "downloading" ||
      !["unavailable", "incompatible"].includes(host.status)) return;
  uninstallStatus = "";
  installerStatus = "downloading";
  publish();
  try {
    installerId = await browser.downloads.download({
      url: installerUrl, filename: "ChatGPT-Export-Host-Setup.exe", saveAs: false
    });
    const [download] = await browser.downloads.search({ id: installerId });
    if (installerStatus === "downloading") trackInstaller(download?.state);
  } catch {
    installerId = null;
    installerStatus = "failed";
    publish();
  }
}

async function uninstallHost() {
  if (active.has(state.phase) || uninstalling || host.status !== "ready" || !host.canUninstall) return;
  uninstalling = true;
  uninstallStatus = "";
  publish();
  try {
    const reply = await hostRequest("uninstall");
    if (reply.type !== "uninstall" || !["launched", "busy", "legacy", "failed"].includes(reply.result)) {
      throw new Error();
    }
    uninstallStatus = reply.result;
    if (reply.result === "launched") {
      // The uninstaller has its own UI and outlives the initiating native connection.
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        await checkHost();
        if (host.status !== "maintenance") break;
      }
    }
  } catch {
    uninstallStatus = "failed";
  } finally {
    uninstalling = false;
    if (uninstallStatus === "launched" && host.status === "ready") uninstallStatus = "";
    publish();
  }
}
