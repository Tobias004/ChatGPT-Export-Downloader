"use strict";

const ExportPolicy = (() => {
  const accountHosts = ["chatgpt.com", "chat.openai.com"];
  const fileHosts = ["files.oaiusercontent.com", "persistent.oaistatic.com"];
  const exportPage = "https://chatgpt.com/data-export/download";
  const menuPatterns = [
    exportPage,
    ...accountHosts.flatMap(host => [
      "backend-api/content?*", "backend-api/data_export*", "backend-api/accounts/data_export*",
      "api/data_export*", "api/accounts/data_export*"
    ].map(path => "https://" + host + "/" + path)),
    ...fileHosts.map(host => "https://" + host + "/*.zip?*")
  ];

  function isExportQuery(query) {
    const params = new Map();
    for (const part of query.split("&")) {
      const equals = part.indexOf("=");
      const key = part.slice(0, equals);
      if (equals < 1 || equals === part.length - 1 ||
          !/^(?:id|v|ts|p|cid|sig)$/.test(key) || params.has(key)) return false;
      params.set(key, part.slice(equals + 1));
    }
    if (!params.has("id")) return false;
    return params.get("p") === "de" && /^[0-9]+$/.test(params.get("ts") || "") &&
      params.has("cid") && params.has("sig");
  }

  function isExportPage(raw) {
    if (typeof raw !== "string" || raw.length > 32768 || !raw.startsWith(exportPage + "#") ||
        /[^\x21-\x7e]|\\/.test(raw)) return false;
    const fragment = raw.slice(exportPage.length + 1);
    if (!fragment || /[?#]/.test(fragment[0]) || fragment.includes("#")) return false;
    const ids = new URLSearchParams(fragment).getAll("id");
    return ids.length === 1 && Boolean(ids[0]);
  }

  function exportUrl(raw, redirect = false) {
    if (typeof raw !== "string" || raw.length > 32768 || !/^https:\/\//i.test(raw) ||
        /[^\x21-\x7e]|[\\#]/.test(raw)) return null;
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    const { hostname, pathname, search } = url;
    if (hostname === "chatgpt.com" && pathname === "/backend-api/estuary/content" &&
        isExportQuery(search.slice(1))) return url;
    if (accountHosts.includes(hostname)) {
      if (/^\/(?:backend-api|api)\/(?:accounts\/)?data_export(?:\/[^/]+)*\/?$/.test(pathname) &&
          (search || /data_export\/.+[A-Za-z0-9_-]{16}/.test(pathname))) return url;
      if (pathname === "/backend-api/content" && /[?&]id=[^&]+/.test(search) && /[?&]sig=[^&]+/.test(search)) {
        return url;
      }
    }
    if (fileHosts.includes(hostname) &&
        (redirect || (/\.zip$/i.test(pathname) && /[?&](?:sig|signature|x-amz-signature)=[^&]+/i.test(search)))) {
      return url;
    }
    return null;
  }

  function cookieHeader(cookies, url) {
    const firstParty = url.hostname === "chat.openai.com" ? "openai.com" :
      url.hostname.split(".").slice(-2).join(".");
    const applicable = cookies.filter(cookie => {
      const domain = cookie.domain.toLowerCase().replace(/^\./, "");
      if (url.hostname !== domain && (cookie.hostOnly || !url.hostname.endsWith("." + domain))) return false;
      if (cookie.partitionKey || (cookie.firstPartyDomain && cookie.firstPartyDomain !== firstParty)) return false;
      if (cookie.secure && url.protocol !== "https:") return false;
      const path = cookie.path || "/";
      if (url.pathname !== path && !url.pathname.startsWith(path.endsWith("/") ? path : path + "/")) return false;
      return /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(cookie.name) &&
        /^(?:"[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*"|[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*)$/.test(cookie.value);
    });
    const isolated = applicable.some(cookie => cookie.firstPartyDomain === firstParty);
    return applicable
      .filter(cookie => isolated ? cookie.firstPartyDomain === firstParty : !cookie.firstPartyDomain)
      .sort((left, right) => (right.path || "/").length - (left.path || "/").length)
      .map(cookie => cookie.name + "=" + cookie.value)
      .join("; ");
  }

  return { isExportPage, exportUrl, cookieHeader, menuPatterns };
})();
