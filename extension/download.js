"use strict";

const element = id => document.getElementById(id);
const linkInput = element("export-link");
const numbers = new Intl.NumberFormat("de-DE");
const failures = {
  "unsupported-link": "Dieser Link entspricht keinem unterstützten ChatGPT-Exportlink.",
  "resolve-failed": "Die ChatGPT-Seite hat keinen gültigen Download gestartet. Prüfe, ob du im aktiven Firefox-Container mit dem richtigen Konto angemeldet bist und der Exportlink noch gültig ist.",
  "redirect-target": "Die Weiterleitung ist ungültig oder führt zu einem nicht freigegebenen Ziel.",
  "link-expired": "Der Exportlink ist abgelaufen, ungültig oder nicht für diese Sitzung freigegeben. Füge einen neuen Link ein oder wähle ihn im Kontextmenü.",
  "range-ignored": "Der Server hat HTTP 200 statt 206 gesendet. Der Download wurde an dieser Stelle gestoppt.",
  "content-range": "Der Server hat einen fehlenden oder ungültigen Byte-Bereich geliefert.",
  "identity": "Die Identität des Exports hat sich geändert oder lässt sich für diesen Link nicht bestätigen.",
  "no-validator": "Der Server liefert keine verlässliche Kennung für die weiteren Blöcke.",
  "resume-no-validator": "Der bisherige Export hat kein starkes ETag. Wähle für einen neuen Download einen anderen Dateinamen.",
  "response-format": "Der Server hat für den angeforderten ZIP-Block ein unerwartetes Format geliefert.",
  "block-length": "Die empfangene Blockgröße passt nicht zum angeforderten Byte-Bereich.",
  "response-headers": "Die Antwort enthält ungültige oder mehrdeutige HTTP-Header.",
  "retry-http": "Der Server hat auch nach mehreren Versuchen vorübergehende HTTP-Fehler gemeldet.",
  "retry-network": "Die Netzwerkverbindung blieb nach mehreren Versuchen unterbrochen.",
  "retry-short-block": "Der Block blieb auch nach mehreren Versuchen unvollständig.",
  "network": "curl konnte keine vollständige Verbindung zum Downloadserver herstellen.",
  "tls": "Die TLS-Zertifikatsprüfung ist fehlgeschlagen.",
  "http-error": "Der Server hat den Download mit einem unerwarteten HTTP-Status abgelehnt.",
  "invalid-zip": "Die ZIP-Integritätsprüfung ist fehlgeschlagen. Die Teildatei bleibt erhalten.",
  "target-name": "Gib einen gültigen Windows-Dateinamen mit der Endung .zip ein.",
  "target-directory": "Gib den vollständigen Pfad zu einem vorhandenen Verzeichnis auf einem lokalen Laufwerk ein.",
  "target-exists": "Unter diesem Namen gibt es bereits eine fertige ZIP-Datei.",
  "target-lock": "Das Ziel ist belegt oder die Sperrdatei konnte nicht geöffnet werden.",
  "checkpoint": "Teildatei und gespeicherter Fortschritt passen nicht zusammen.",
  "rename": "Die geprüfte Teildatei konnte nicht in .zip umbenannt werden.",
  "cookies": "Firefox konnte die Cookies für diesen Link und diesen Tab nicht bereitstellen.",
  "native-missing": "Firefox konnte den Native Host nicht starten. Prüfe die Installation unter Windows.",
  "native-disconnected": "Die Verbindung zum Native Host wurde unterbrochen.",
  "native-host": "Der Native Host konnte den Download nicht ausführen.",
  "prerequisites": "Die Windows-Komponenten für den Download konnten nicht geladen werden.",
  "protocol": "Die Erweiterung und der Native Host konnten den Auftrag nicht austauschen.",
  "local-error": "Beim Schreiben oder Lesen der lokalen Dateien ist ein Fehler aufgetreten. Prüfe Speicherplatz und Schreibrechte."
};
const messages = {
  idle: "Füge den Link aus der Exportmail ein.",
  ready: "Der Exportlink ist ausgewählt. Prüfe das Ziel und starte den Download.",
  resolving: "Die ChatGPT-Seite ermittelt die Download-Adresse.",
  starting: "Der Native Host wird gestartet.",
  running: "Download läuft.",
  verifying: "Das ZIP-Archiv wird geprüft.",
  pausing: "Download wird pausiert.",
  cancelling: "Download wird abgebrochen.",
  paused: "Pausiert. Bestätigte Blöcke bleiben gespeichert.",
  cancelled: "Abgebrochen. Bestätigte Blöcke bleiben gespeichert.",
  done: "Download abgeschlossen. Die ZIP-Datei wurde geprüft."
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
    checking: "Installation wird geprüft.",
    ready: `Installiert und kompatibel${host.version ? " · Version " + host.version : ""}.`,
    unavailable: "Die Windows-Komponente fehlt oder ist für Firefox nicht erreichbar.",
    incompatible: "Die installierte Windows-Komponente ist mit dieser Erweiterung nicht kompatibel.",
    maintenance: "Windows installiert oder deinstalliert die Komponente."
  };
  const notices = {
    downloading: "Firefox lädt den Installer herunter.",
    failed: "Der Installer ist noch nicht veröffentlicht oder konnte nicht heruntergeladen werden.",
    saved: "Öffne den heruntergeladenen Installer in Firefox einmal selbst. Windows kann eine SmartScreen-Warnung anzeigen, da der Installer unsigniert ist. Prüfe danach die Installation erneut.",
    launched: ready ? "Das Windows-Deinstallationsprogramm ist geöffnet." : "",
    busy: "Beende zuerst alle laufenden Downloads.",
    legacy: "Verwende das bisherige Deinstallationsskript aus dem Projekt.",
    uninstallFailed: "Die Deinstallation konnte nicht gestartet werden. Verwende unter Windows „Installierte Apps“ oder bei einer Skript-Installation das bisherige Deinstallationsskript."
  };
  const notice = uninstallStatus ? notices[uninstallStatus === "failed" ? "uninstallFailed" : uninstallStatus] :
    notices[installerStatus] || (ready && !host.canUninstall ? notices.legacy :
      host.status === "unavailable" ? "Für die Deinstallation einer früheren Installation verwende „Installierte Apps“ in Windows oder bei einer Skript-Installation die Datei Uninstall.ps1." : "");
  element("host-status").textContent = descriptions[host.status];
  element("host-notice").textContent = notice || "";
  element("host-notice").hidden = !notice;
  const install = element("host-install");
  install.hidden = !offer;
  install.disabled = busy || uninstalling || installerStatus === "downloading";
  install.textContent = host.status === "incompatible" ? "Windows-Komponente aktualisieren" : "Windows-Komponente herunterladen";
  const uninstall = element("host-uninstall");
  uninstall.hidden = !(ready && host.canUninstall);
  uninstall.disabled = busy || uninstalling;
  element("host-check").disabled = host.status === "checking";
  element("target").hidden = !ready && !busy;
  element("status").hidden = !ready && !busy;
}

function formatSpeed(value) {
  if (!value) return "—";
  if (value >= 1024 * 1024) return (value / (1024 * 1024)).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " MiB/s";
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
  const reported = state.phase === "error" ? failures[state.code] || "Der Download ist fehlgeschlagen." :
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
  element("bytes").textContent = numbers.format(state.bytes) +
    (state.total ? " / " + numbers.format(state.total) : "") + " Bytes";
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
    (downloadState.phase === "paused" || downloadState.committed > 0) ? "Fortsetzen" : "Starten";
}

function send(message) {
  return browser.runtime.sendMessage(message).catch(() => {
    const status = element("status");
    status.textContent = "Die Erweiterung konnte den Auftrag nicht verarbeiten.";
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
  if (window.confirm("Windows-Komponente deinstallieren? Das Firefox-Add-on und deine Exportdateien bleiben erhalten.")) {
    void send({ type: "host-uninstall" });
  }
});
element("log").addEventListener("click", async () => {
  const data = await send({ type: "diagnostic-log" });
  if (!data) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "ChatGPT-Export-Diagnose.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

browser.runtime.onMessage.addListener(message => {
  if (message && message.type === "export-state") render(message.state);
});

void send({ type: "view" }).then(state => { if (state) render(state); });
