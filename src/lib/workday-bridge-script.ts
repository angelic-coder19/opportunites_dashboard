// src/lib/workday-bridge-script.ts
// Builds the console script an admin pastes on Workday Jobs Hub
// (wd5.myworkday.com) to sync UAPB jobs using their own logged-in session.
//
// Design goals — one paste, no babysitting:
//  - Tries the search API directly with the page's cookies first.
//  - If Workday insists on its session-secure-token, the script captures it
//    from the page's own traffic (both fetch and XMLHttpRequest) and waits up
//    to WAIT_MS for the admin to scroll/search once.
//  - Pages are fetched with retries; jobs are slimmed and uploaded in chunks.
//  - If the upload is blocked (e.g. Workday's Content-Security-Policy), the
//    jobs are downloaded as a JSON file to upload in Admin → Scrapers.
//
// Keep this ES2017 and dependency-free: it runs as-is in the browser console.

export const BRIDGE_UPLOAD_CHUNK_SIZE = 50;

export function buildWorkdayBridgeScript(bridgeUrl: string, code: string, searchPath: string): string {
  return `(async function uapbWorkdaySync() {
  "use strict";
  var BRIDGE_URL = ${JSON.stringify(bridgeUrl)};
  var CODE = ${JSON.stringify(code)};
  var SEARCH_PATH = ${JSON.stringify(searchPath)};
  var PAGE_LIMIT = 50, MAX_PAGES = 40, CHUNK = ${BRIDGE_UPLOAD_CHUNK_SIZE}, WAIT_MS = 120000, MAX_STRING = 6000;
  var SKIP_HEADERS = { cookie: 1, host: 1, "content-length": 1, origin: 1, referer: 1, "user-agent": 1, connection: 1, "accept-encoding": 1 };

  function log() {
    var args = Array.prototype.slice.call(arguments);
    console.log.apply(console, ["%c[UAPB Workday Sync]", "color:#c47d0a;font-weight:bold"].concat(args));
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  if (location.hostname.indexOf("myworkday.com") === -1) {
    alert("Run this on Workday Jobs Hub (wd5.myworkday.com), not on " + location.hostname + ".");
    return { ok: false };
  }

  // ── 1. Capture the page's own searchJobs request (fetch + XHR) ──────────────
  var state = window.__uapbWorkday || (window.__uapbWorkday = { captured: null, hooked: false });

  function lowerHeaders(h) {
    var out = {};
    if (!h) return out;
    if (typeof h.forEach === "function" && !Array.isArray(h)) { h.forEach(function (v, k) { out[String(k).toLowerCase()] = v; }); return out; }
    if (Array.isArray(h)) { h.forEach(function (p) { out[String(p[0]).toLowerCase()] = p[1]; }); return out; }
    Object.keys(h).forEach(function (k) { out[k.toLowerCase()] = h[k]; });
    return out;
  }
  function remember(url, method, headers, body) {
    if (!url || String(url).indexOf("searchJobs") === -1) return;
    state.captured = { url: String(url), method: String(method || "GET").toUpperCase(), headers: lowerHeaders(headers), body: typeof body === "string" ? body : null };
  }
  if (!state.hooked) {
    state.hooked = true;
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        var isReq = input && typeof input === "object" && "url" in input;
        remember(isReq ? input.url : input, (init && init.method) || (isReq && input.method), (init && init.headers) || (isReq && input.headers), init && init.body);
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
    var XP = XMLHttpRequest.prototype, xOpen = XP.open, xSet = XP.setRequestHeader, xSend = XP.send;
    XP.open = function (method, url) { this.__uapb = { method: method, url: url, headers: {} }; return xOpen.apply(this, arguments); };
    XP.setRequestHeader = function (k, v) { if (this.__uapb) this.__uapb.headers[String(k).toLowerCase()] = v; return xSet.apply(this, arguments); };
    XP.send = function (body) { try { var m = this.__uapb; if (m) remember(m.url, m.method, m.headers, body); } catch (e) {} return xSend.apply(this, arguments); };
  }

  // ── 2. Fetch every page ─────────────────────────────────────────────────────
  function buildRequest(tpl, offset) {
    var url = new URL(tpl ? tpl.url : SEARCH_PATH, location.origin);
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("limit", String(PAGE_LIMIT));
    var method = tpl ? tpl.method : "GET";
    var headers = { accept: "application/json, */*", "content-type": "application/json" };
    if (tpl) Object.keys(tpl.headers).forEach(function (k) { if (!SKIP_HEADERS[k] && k.indexOf("sec-") !== 0) headers[k] = tpl.headers[k]; });
    var body;
    if (tpl && tpl.body && method !== "GET") {
      try { var j = JSON.parse(tpl.body); j.offset = offset; j.limit = PAGE_LIMIT; body = JSON.stringify(j); } catch (e) { body = tpl.body; }
    }
    return { url: url.toString(), init: { method: method, headers: headers, body: body, credentials: "include" } };
  }

  async function fetchPage(tpl, offset) {
    var lastErr = null;
    for (var attempt = 1; attempt <= 3; attempt++) {
      try {
        var req = buildRequest(tpl, offset);
        var res = await fetch(req.url, req.init);
        if (res.status === 401 || res.status === 403) return { auth: true };
        var text = await res.text();
        if (res.ok && text.trim().charAt(0) === "{") {
          var body = JSON.parse(text);
          var items = body.data || body.jobs || body.jobPostings || body.results;
          if (Array.isArray(items)) return { items: items, total: typeof body.total === "number" ? body.total : null };
        }
        if (res.ok) return { auth: true }; // HTML/login page instead of JSON
        lastErr = "HTTP " + res.status;
      } catch (e) { lastErr = e && e.message ? e.message : String(e); }
      await sleep(600 * attempt);
    }
    throw new Error("Workday request failed: " + lastErr);
  }

  async function firstPage() {
    var direct = await fetchPage(state.captured, 0);
    if (!direct.auth) return { tpl: state.captured, page: direct };
    log("Waiting for Workday's search request… scroll the job list or press Search once (up to 2 minutes).");
    var deadline = Date.now() + WAIT_MS, before = state.captured;
    while (Date.now() < deadline) {
      await sleep(1000);
      if (state.captured && state.captured !== before) {
        var retry = await fetchPage(state.captured, 0);
        if (!retry.auth) return { tpl: state.captured, page: retry };
        before = state.captured;
      }
    }
    throw new Error("Couldn't read jobs from Workday. Make sure you are logged in and on Jobs Hub, clear any search filters, then generate a new script.");
  }

  function slim(value, depth) {
    if (typeof value === "string") return value.length > MAX_STRING ? value.slice(0, MAX_STRING) : value;
    if (!value || typeof value !== "object" || depth > 6) return value;
    if (Array.isArray(value)) return value.slice(0, 50).map(function (v) { return slim(v, depth + 1); });
    var out = {};
    Object.keys(value).forEach(function (k) { out[k] = slim(value[k], depth + 1); });
    return out;
  }

  function downloadJson(jobs, complete) {
    var blob = new Blob([JSON.stringify({ source: "workday", exportedAt: new Date().toISOString(), complete: complete, jobs: jobs })], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "uapb-workday-jobs-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
  }

  try {
    var first = await firstPage();
    var jobs = first.page.items.slice(), total = first.page.total, offset = jobs.length, complete = false;
    log("Fetched " + jobs.length + (total ? " / " + total : "") + " jobs");
    for (var p = 1; p < MAX_PAGES; p++) {
      if (total !== null && offset >= total) { complete = true; break; }
      var page = await fetchPage(first.tpl, offset);
      if (page.auth) throw new Error("Workday session ended mid-sync. Refresh Jobs Hub and run a new script.");
      if (!page.items.length) { complete = true; break; }
      jobs = jobs.concat(page.items); offset += page.items.length;
      if (page.total !== null) total = page.total;
      log("Fetched " + jobs.length + (total ? " / " + total : "") + " jobs");
    }
    if (!complete && total !== null && offset >= total) complete = true;
    jobs = jobs.map(function (j) { return slim(j, 0); });

    // ── 3. Upload in chunks ───────────────────────────────────────────────────
    var importId = null, result = null;
    try {
      for (var i = 0; i < jobs.length || i === 0; i += CHUNK) {
        var chunk = jobs.slice(i, i + CHUNK), last = i + CHUNK >= jobs.length;
        var res = await fetch(BRIDGE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + CODE },
          body: JSON.stringify({ importId: importId, jobs: chunk, final: last, complete: complete }),
        });
        result = await res.json().catch(function () { return { ok: false, message: "HTTP " + res.status }; });
        if (!res.ok || !result.ok) throw Object.assign(new Error(result.message || ("HTTP " + res.status)), { server: true });
        importId = result.importId;
        if (!last) log("Uploaded " + Math.min(i + CHUNK, jobs.length) + " / " + jobs.length);
        if (last) break;
      }
    } catch (uploadErr) {
      if (uploadErr && uploadErr.server) throw uploadErr;
      downloadJson(jobs, complete);
      log("Upload was blocked by the browser (" + (uploadErr && uploadErr.message) + "). A JSON file was downloaded instead — upload it in Admin → Scrapers → Workday → Upload file.");
      return { ok: false, downloaded: true };
    }
    log("✅ " + result.message);
    alert("UAPB Workday sync complete.\\n\\n" + result.message);
    return result;
  } catch (err) {
    var msg = err && err.message ? err.message : String(err);
    log("❌ " + msg);
    alert("UAPB Workday sync failed:\\n\\n" + msg);
    return { ok: false, message: msg };
  }
})();`;
}
