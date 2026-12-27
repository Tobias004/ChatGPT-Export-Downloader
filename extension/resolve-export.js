"use strict";

async function resolveExport(job, signal) {
  const options = { url: "about:blank", active: false };
  if (Number.isInteger(job.windowId)) options.windowId = job.windowId;
  if (job.storeId !== "firefox-default" && job.storeId !== "firefox-private") {
    options.cookieStoreId = job.storeId;
  }
  const tab = await browser.tabs.create(options);
  let onRequest, onRemoved, onAbort, timer;
  try {
    if (signal.aborted || tab.cookieStoreId !== job.storeId) throw new Error();
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new Error());
      onRequest = request => {
        if (request.tabId !== tab.id || request.type !== "main_frame" || request.method !== "GET") return undefined;
        const url = ExportPolicy.exportUrl(request.url);
        if (url?.origin !== "https://chatgpt.com" || url.pathname !== "/backend-api/estuary/content") {
          fail();
        } else {
          resolve(request.url);
        }
        // The native downloader will make the first GET for the archive.
        return { cancel: true };
      };
      onRemoved = tabId => { if (tabId === tab.id) fail(); };
      onAbort = fail;
      const filter = { tabId: tab.id, types: ["main_frame"],
        urls: ["https://chatgpt.com/backend-api/estuary/content?*"] };
      browser.webRequest.onBeforeRequest.addListener(onRequest, filter, ["blocking"]);
      browser.tabs.onRemoved.addListener(onRemoved);
      signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(fail, 45000);
      browser.tabs.update(tab.id, { url: job.url }).catch(fail);
    });
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    if (onRequest) browser.webRequest.onBeforeRequest.removeListener(onRequest);
    if (onRemoved) browser.tabs.onRemoved.removeListener(onRemoved);
    await browser.tabs.remove(tab.id).catch(() => {});
  }
}
