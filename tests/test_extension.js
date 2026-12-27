"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const extension = path.join(__dirname, "..", "extension");
const pageUrl = "moz-extension://fixture/download.html";
const extensionId = "chatgpt-export-downloader@local-tools.example";
const { version } = require("../extension/manifest.json");
const sourceUrl = "https://chatgpt.com/backend-api/content?id=fixture&sig=private-test";
const pastedUrl = "https://chatgpt.com/backend-api/content?id=mail&sig=mail-token%2Bfixture";
const exportPage = "https://chatgpt.com/data-export/download#id=fixture-page&v=0";
const resolvedUrl = "https://chatgpt.com/backend-api/estuary/content?id=fixture-download&ts=123&p=de&cid=mail&sig=observed%2bSignature%3D&v=0";
const targetUrl = "https://files.oaiusercontent.com/fixture.zip?signature=private-test";
const sessionCookie = "private-session";
const pathCookie = "private-path";
const fileCookie = "private-file";

function event() {
  const handlers = [];
  return {
    addListener(handler) { handlers.push(handler); },
    removeListener(handler) {
      const index = handlers.indexOf(handler);
      if (index >= 0) handlers.splice(index, 1);
    },
    emit(...args) { return handlers.map(handler => handler(...args)); }
  };
}

function simpleCookie(name, value, options = {}) {
  return { name, value, domain: "chatgpt.com", hostOnly: true, path: "/", secure: true, ...options };
}

async function test(locale) {
  const language = locale.startsWith("de") ? "de" : "en";
  const translations = require(`../extension/_locales/${language}/messages.json`);
  let menuTitle;
  const cookieQueries = [];
  const storageWrites = [];
  const tabs = [];
  const messages = [];
  const nativeJobs = [];
  const installerDownloads = [];
  let hostReply = { type: "hello", version: "1.1.0", directory: "C:\\Downloads" };
  let uninstallReply;
  let uninstallRequests = 0;
  let failDownload = false;
  const navigations = [];
  const closedTabs = [];
  const browser = {
    i18n: {
      getMessage(key) {
        assert(translations[key], `Missing ${language} message: ${key}`);
        return translations[key].message;
      }
    },
    runtime: {
      id: extensionId,
      getURL: () => pageUrl,
      getManifest: () => ({ version }),
      onMessage: event(),
      sendMessage: async message => { messages.push(message); },
      connectNative: () => {
        const job = {
          posts: [],
          onMessage: event(),
          onDisconnect: event(),
          postMessage(message) {
            this.posts.push(message);
            if (message.type === "hello") {
              queueMicrotask(() => hostReply ? this.onMessage.emit(hostReply) : this.onDisconnect.emit());
            } else if (message.type === "uninstall") {
              uninstallRequests++;
              queueMicrotask(() => this.onMessage.emit(uninstallReply));
            } else if (message.type === "start") {
              nativeJobs.push(this);
            }
          },
          disconnect() {}
        };
        return job;
      }
    },
    downloads: {
      onChanged: event(),
      async download(options) {
        installerDownloads.push(options);
        if (failDownload) throw new Error();
        return 42;
      },
      search: async () => [{ state: "in_progress" }]
    },
    cookies: {
      async getAll(query) {
        cookieQueries.push(query);
        return [
          simpleCookie("session", sessionCookie),
          simpleCookie("api", pathCookie, { path: "/backend-api" }),
          simpleCookie("differentPath", "blocked", { path: "/backend" }),
          simpleCookie("badValue", "blocked; header"),
          simpleCookie("partitioned", "blocked", { partitionKey: { topLevelSite: "https://elsewhere.test" } }),
          simpleCookie("wrongSite", "blocked", { firstPartyDomain: "elsewhere.test" }),
          simpleCookie("files", fileCookie, { domain: "files.oaiusercontent.com" }),
          simpleCookie("hostOnly", "blocked", { domain: "oaiusercontent.com" })
        ];
      }
    },
    storage: {
      local: {
        get: async () => ({}),
        set: async value => { storageWrites.push(value); }
      }
    },
    tabs: {
      create: async options => {
        tabs.push(options);
        return { id: 21, cookieStoreId: options.cookieStoreId };
      },
      update: async (id, info) => { navigations.push({ id, url: info.url }); },
      remove: async id => { closedTabs.push(id); },
      onRemoved: event()
    },
    webRequest: { onBeforeRequest: event() },
    menus: { create(options) { menuTitle = options.title; }, onClicked: event() },
    browserAction: { setBadgeText: async () => {} }
  };
  const sandbox = vm.createContext({ browser, URL, URLSearchParams, AbortController,
    setTimeout: (callback, time) => setTimeout(callback, time === 2000 ? 1 : time), clearTimeout,
    performance, navigator: { userAgent: "Firefox fixture" } });
  for (const script of ["policy.js", "resolve-export.js", "host-management.js", "background.js"]) {
    vm.runInContext(fs.readFileSync(path.join(extension, script), "utf8"), sandbox, { filename: script });
  }
  const policy = vm.runInContext("ExportPolicy", sandbox);
  assert(policy.exportUrl(sourceUrl));
  assert(policy.exportUrl(targetUrl));
  assert(!policy.exportUrl("https://chatgpt.com/c/fixture"));
  assert(!policy.exportUrl("https://chatgpt.com.evil.test/backend-api/content?id=fixture&sig=fixture"));
  assert(!policy.exportUrl("https://chatgpt.com@evil.test/backend-api/content?id=fixture&sig=fixture"));
  assert(!policy.exportUrl("http://chatgpt.com/backend-api/content?id=fixture&sig=fixture"));
  assert(!policy.exportUrl("https://chatgpt.com:8443/backend-api/content?id=fixture&sig=fixture"));
  assert(!policy.exportUrl("https://chatgpt.com/backend-api/content?id=fixture"));
  assert(!policy.exportUrl("https://evil.test/archive.zip?sig=fixture", true));
  assert(policy.isExportPage(exportPage));
  assert(!policy.exportUrl(exportPage));
  assert(!policy.isExportPage(exportPage.replace("chatgpt.com", "chatgpt.com.evil.test")));
  assert(!policy.isExportPage(exportPage + "&id=another"));
  assert(policy.exportUrl(resolvedUrl));
  assert(!policy.exportUrl(resolvedUrl.replace("&p=de", "&p=fs")));
  assert(!policy.exportUrl(resolvedUrl + "&id=another"));

  const sender = { id: extensionId, url: pageUrl };
  const send = async message => (await Promise.all(browser.runtime.onMessage.emit(message, sender)))[0];
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await send({ type: "view" });
  await settle();
  assert.equal((await send({ type: "view" })).directory, "C:\\Downloads");
  assert.equal((await send({ type: "view" })).filename,
    language === "de" ? "ChatGPT-Datenexport.zip" : "ChatGPT-Data-Export.zip");
  assert.equal(menuTitle, language === "de" ? "ChatGPT-Datenexport herunterladen" : "Download ChatGPT data export");
  await Promise.all(browser.menus.onClicked.emit(
    { menuItemId: "download-chatgpt-export", linkUrl: sourceUrl },
    { windowId: 7, cookieStoreId: "firefox-container-4" }
  ));
  assert.equal(tabs[0].windowId, 7);
  assert.equal((await send({ type: "view" })).phase, "ready");

  await send({ type: "start", directory: "C:\\Downloads", filename: "export.zip" });
  const first = nativeJobs[0];
  assert.equal(first.posts[0].url, sourceUrl);
  first.onMessage.emit({ type: "cookies", url: sourceUrl, requestId: 1 });
  first.onMessage.emit({ type: "cookies", url: targetUrl, requestId: 2, redirect: true });
  first.onMessage.emit({ type: "cookies", url: "https://evil.test/", requestId: 3, redirect: true });
  await settle();
  const replies = new Map(first.posts.filter(message => message.type === "cookies")
    .map(message => [message.requestId, message]));
  assert.equal(replies.get(1).cookie, "api=" + pathCookie + "; session=" + sessionCookie);
  assert.equal(replies.get(2).cookie, "files=" + fileCookie);
  assert.equal(replies.get(3).ok, false);
  assert.equal(cookieQueries.length, 2);
  assert(cookieQueries.every(query => query.storeId === "firefox-container-4"));

  first.onMessage.emit({ type: "progress", bytes: 5, total: 10 });
  first.onMessage.emit({ type: "transfer", bytes: 9, total: 10 });
  assert.equal((await send({ type: "view" })).bytes, 9);
  await send({ type: "pause" });
  assert.equal(first.posts.at(-1).type, "pause");
  first.onMessage.emit({ type: "paused" });
  assert.equal((await send({ type: "view" })).phase, "paused");
  assert.equal((await send({ type: "view" })).bytes, 5);

  await send({ type: "start", directory: "C:\\Downloads", filename: "export.zip" });
  assert.equal(nativeJobs[1].posts[0].url, sourceUrl);
  await send({ type: "cancel" });
  nativeJobs[1].onMessage.emit({ type: "cancelled" });
  assert.equal((await send({ type: "view" })).canStart, false);

  const manualStart = { type: "start", directory: "C:\\Downloads", filename: "export.zip",
    storeId: "firefox-container-8" };
  assert.equal(await send({ ...manualStart, link: "https://evil.test/archive.zip?sig=blocked" }), false);
  assert.equal((await send({ type: "view" })).code, "unsupported-link");
  assert.equal(await send({ ...manualStart, link: pastedUrl, storeId: undefined }), false);
  assert.equal((await send({ type: "view" })).code, "cookies");
  assert.equal(nativeJobs.length, 2);

  assert.equal(await send({ ...manualStart, link: pastedUrl }), true);
  const fromMail = nativeJobs[2];
  assert.equal(fromMail.posts[0].url, pastedUrl);
  fromMail.onMessage.emit({ type: "cookies", url: pastedUrl, requestId: 1 });
  await settle();
  assert.equal(cookieQueries.at(-1).storeId, "firefox-container-8");
  assert.equal(fromMail.posts.at(-1).cookie, "api=" + pathCookie + "; session=" + sessionCookie);
  assert.equal(await send({ ...manualStart, link: sourceUrl }), false);
  assert.equal(nativeJobs.length, 3);

  fromMail.onMessage.emit({ type: "cancelled" });
  const pending = send({ ...manualStart, link: exportPage, windowId: 7 });
  await settle();
  assert.equal((await send({ type: "view" })).phase, "resolving");
  assert.equal(tabs.at(-1).cookieStoreId, "firefox-container-8");
  assert.equal(tabs.at(-1).windowId, 7);
  assert.deepEqual(navigations.at(-1), { id: 21, url: exportPage });
  const request = browser.webRequest.onBeforeRequest;
  const downloadRequest = { tabId: 21, type: "main_frame", method: "GET", url: resolvedUrl };
  assert.equal(request.emit({ ...downloadRequest, tabId: 22 })[0], undefined);
  assert.equal(request.emit({ ...downloadRequest, method: "HEAD" })[0], undefined);
  assert.equal(request.emit({ ...downloadRequest, type: "xmlhttprequest" })[0], undefined);
  assert.equal(nativeJobs.length, 3);
  assert.equal(request.emit(downloadRequest)[0].cancel, true);
  assert.equal(await pending, true);
  const resolved = nativeJobs[3];
  assert.equal(resolved.posts[0].url, resolvedUrl);
  assert.equal(closedTabs.at(-1), 21);
  assert.equal(request.emit(downloadRequest).length, 0);
  resolved.onMessage.emit({ type: "cookies", url: resolvedUrl, requestId: 1 });
  await settle();
  assert.equal(cookieQueries.at(-1).storeId, "firefox-container-8");
  assert.equal(resolved.posts.at(-1).cookie, "api=" + pathCookie + "; session=" + sessionCookie);
  resolved.onMessage.emit({ type: "cancelled" });
  const cancelled = send({ ...manualStart, link: exportPage, windowId: 7 });
  await settle();
  await send({ type: "cancel" });
  await cancelled;
  assert.equal((await send({ type: "view" })).phase, "cancelled");
  assert.equal(nativeJobs.length, 4);
  assert.equal(request.emit(downloadRequest).length, 0);

  hostReply = null;
  await send({ type: "host-check" });
  assert.equal(messages.at(-1).state.host.status, "unavailable");
  assert.equal(await send({ ...manualStart, link: sourceUrl }), false);
  failDownload = true;
  await send({ type: "host-install" });
  assert.equal(messages.at(-1).state.installerStatus, "failed");
  failDownload = false;
  await send({ type: "host-install" });
  assert.equal(installerDownloads.at(-1).url,
    "https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe");
  browser.downloads.onChanged.emit({ id: 42, state: { current: "complete" } });
  assert.equal(messages.at(-1).state.installerStatus, "saved");

  hostReply = { type: "hello", version: "2.0.0", protocol: 2, directory: "C:\\Downloads" };
  await send({ type: "host-check" });
  assert.equal(messages.at(-1).state.host.status, "incompatible");
  hostReply = { type: "hello", version: "1.2.0", protocol: 1, canUninstall: true };
  await send({ type: "host-check" });
  assert.equal(messages.at(-1).state.host.canUninstall, true);
  assert.equal(await send({ ...manualStart, link: sourceUrl }), true);
  await send({ type: "host-uninstall" }); // A download blocks the request before the host is called.
  assert.equal(uninstallRequests, 0);
  nativeJobs.at(-1).onMessage.emit({ type: "cancelled" });
  uninstallReply = { type: "uninstall", result: "busy" };
  await send({ type: "host-uninstall" });
  assert.equal(messages.at(-1).state.uninstallStatus, "busy");
  uninstallReply = { type: "uninstall", result: "launched" };
  await send({ type: "host-uninstall" }); // Simulates cancelling the Windows uninstaller.
  assert.equal(messages.at(-1).state.host.status, "ready");
  const removal = send({ type: "host-uninstall" });
  hostReply = null;
  await removal;
  assert.equal(messages.at(-1).state.host.status, "unavailable");
  hostReply = { type: "hello", version: "1.2.0", protocol: 1, canUninstall: true };
  await send({ type: "host-check" });
  assert.equal(messages.at(-1).state.host.status, "ready");

  const exposed = JSON.stringify([messages, storageWrites, await send({ type: "diagnostic-log" })]);
  for (const secret of [sourceUrl, targetUrl, pastedUrl, exportPage, resolvedUrl, "private-test",
    "mail-token", pathCookie, sessionCookie, fileCookie]) {
    assert(!exposed.includes(secret));
  }
  console.log(locale + ": Firefox API fixtures passed: pasted links, context menu, cookie scoping, progress, pause/resume/cancel, redaction.");
}

Promise.resolve().then(() => test("de")).then(() => test("en")).then(() => test("fr")).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
