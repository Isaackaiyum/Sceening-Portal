/* The web version's bridge. Loaded before app.js.

   The portal's Python runs inside this browser, in a background worker (worker.mjs) using Pyodide. The page talks
   to it exactly as the desktop app talks to its local server: every fetch("/api/...") is handed to the worker
   instead of the network, and links to /api/... files are fetched the same way and saved or opened. Nothing the
   user uploads leaves the browser.

   Only one tab may run the portal at a time, because past runs are kept in the browser's storage and two copies
   writing to it could overwrite each other. */
(function () {
  "use strict";

  window.PORTAL_WEB = true;
  const here = new URL(".", document.currentScript.src);
  let worker = null;
  let nextId = 1;
  const waiting = new Map();
  let markReady;
  let markFailed;
  const ready = new Promise((resolve, reject) => { markReady = resolve; markFailed = reject; });
  ready.catch(() => {});

  /* Start-up screen ------------------------------------------------------------------------------------------ */

  const css = `
  .wb-cover { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; padding: 16px;
    background: rgba(246, 247, 250, 0.97); font: 15px/1.5 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; color: #1B2333; }
  .wb-card { width: min(520px, 100%); background: #fff; border: 1px solid #E1E4EB; border-radius: 14px;
    padding: 28px 28px 24px; box-shadow: 0 12px 40px rgba(20, 30, 60, 0.10); }
  .wb-card h1 { font-size: 20px; margin: 0 0 6px; font-weight: 650; }
  .wb-card p { margin: 0 0 12px; color: #5A6478; }
  .wb-bar { height: 8px; border-radius: 99px; background: #EDEFF3; overflow: hidden; margin: 18px 0 8px; }
  .wb-bar span { display: block; height: 100%; width: 4%; background: #181C62; border-radius: 99px; transition: width .4s ease; }
  .wb-step { font-size: 13.5px; color: #3A4458; min-height: 1.5em; }
  .wb-note { font-size: 13px; margin-top: 14px !important; }
  .wb-error { color: #A4132E !important; white-space: pre-wrap; }
  .wb-btn { margin-top: 6px; font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #181C62;
    background: #181C62; color: #fff; cursor: pointer; }
  .wb-details { font-size: 12px; color: #6B7487; margin-top: 10px; max-height: 140px; overflow: auto; white-space: pre-wrap; }
  @media (prefers-color-scheme: dark) {
    .wb-cover { background: rgba(14, 17, 26, 0.97); color: #E8EBF2; }
    .wb-card { background: #171B26; border-color: #2A3142; }
    .wb-card p, .wb-step { color: #AEB6C6; }
    .wb-bar { background: #262C3A; }
    .wb-bar span { background: #8E97F0; }
  }`;
  let cover = null;
  function showCover() {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    cover = document.createElement("div");
    cover.className = "wb-cover";
    cover.setAttribute("role", "status");
    cover.innerHTML = `
      <div class="wb-card">
        <h1>Starting the screening portal</h1>
        <p>The portal runs entirely in this browser: the files you add never leave this computer.</p>
        <div class="wb-bar" aria-hidden="true"><span></span></div>
        <div class="wb-step">Getting ready…</div>
        <p class="wb-note">The first visit downloads its tools (about 40 MB), which takes a minute or so. After that it
        starts in a few seconds.</p>
      </div>`;
    document.body.append(cover);
  }
  function progress(text, fraction) {
    if (!cover) return;
    cover.querySelector(".wb-step").textContent = text;
    if (typeof fraction === "number") cover.querySelector(".wb-bar span").style.width = `${Math.round(fraction * 100)}%`;
  }
  function problem(title, message, details) {
    if (!cover) showCover();
    const card = cover.querySelector(".wb-card");
    card.innerHTML = "";
    const h = document.createElement("h1");
    h.textContent = title;
    const p = document.createElement("p");
    p.className = "wb-error";
    p.textContent = message;
    const button = document.createElement("button");
    button.className = "wb-btn";
    button.type = "button";
    button.textContent = "Reload";
    button.addEventListener("click", () => location.reload());
    card.append(h, p, button);
    if (details) {
      const d = document.createElement("div");
      d.className = "wb-details";
      d.textContent = details;
      card.append(d);
    }
  }
  function hideCover() {
    if (!cover) return;
    cover.remove();
    cover = null;
  }

  /* The worker ------------------------------------------------------------------------------------------------ */

  function startWorker() {
    worker = new Worker(new URL("worker.mjs", here), { type: "module" });
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === "progress") progress(msg.text, msg.fraction);
      else if (msg.type === "ready") { hideCover(); markReady(); }
      else if (msg.type === "failed") {
        problem("The portal couldn't start", msg.message, msg.details);
        markFailed(new Error(msg.message));
      } else if (msg.type === "response") {
        const pending = waiting.get(msg.id);
        if (!pending) return;
        waiting.delete(msg.id);
        pending.resolve(msg);
      }
    };
    worker.onerror = (event) => {
      const message = "Its engine didn't load. Check your internet connection and reload the page. If it keeps "
        + "happening, try an up-to-date Chrome, Edge, Firefox or Safari.";
      problem("The portal couldn't start", message, event.message || "");
      markFailed(new Error(message));
      for (const pending of waiting.values()) pending.reject(new Error(message));
      waiting.clear();
    };
    // Write what's in memory to the browser's storage when the tab is hidden or closed.
    const flush = () => { if (worker) worker.postMessage({ type: "flush" }); };
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
    window.addEventListener("pagehide", flush);
  }

  function boot() {
    showCover();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (!navigator.locks) { startWorker(); return; }
    navigator.locks.request("screening-portal-web", { ifAvailable: true }, (lock) => {
      if (!lock) {
        problem("The portal is already open in another tab",
          "Use that tab, or close it and then reload this one. Only one tab at a time can use the portal, so your "
          + "past runs, which are kept in this browser, are never overwritten.");
        markFailed(new Error("open in another tab"));
        return undefined;
      }
      startWorker();
      return new Promise(() => {}); // hold the lock while this tab is open
    });
  }

  /* Requests from the app ---------------------------------------------------------------------------------- */

  function apiPath(input) {
    let raw = typeof input === "string" ? input : input instanceof URL ? input.href : input && input.url;
    if (!raw) return null;
    if (raw.startsWith("/api/")) return raw;
    try {
      const url = new URL(raw, location.href);
      if (url.origin === location.origin && url.pathname.startsWith("/api/")) return url.pathname + url.search;
    } catch { /* not a URL */ }
    return null;
  }

  async function ask(method, path, headers, body) {
    await ready;
    const id = nextId++;
    const reply = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    worker.postMessage({ type: "request", id, method, url: path, headers, body }, body ? [body] : []);
    const msg = await reply;
    const empty = [101, 204, 205, 304].includes(msg.status);
    return new Response(empty ? null : msg.body, { status: msg.status, headers: msg.headers });
  }

  const networkFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const path = apiPath(input);
    if (!path) return networkFetch(input, init);
    // Let the browser build the request, so FormData becomes a proper multipart body with its boundary.
    const request = new Request(new URL(path, location.origin), init);
    const method = request.method;
    const body = ["GET", "HEAD"].includes(method) ? null : await request.arrayBuffer();
    const headers = [];
    request.headers.forEach((value, key) => headers.push([key, value]));
    return ask(method, path, headers, body && body.byteLength ? body : null);
  };

  /* Links to files the app makes (downloads, and PDFs opened in a new tab) ------------------------------------ */

  function fileName(response, fallback) {
    const disposition = response.headers.get("content-disposition") || "";
    const star = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (star) { try { return decodeURIComponent(star[1]); } catch { /* fall through */ } }
    const plain = disposition.match(/filename="?([^";]+)"?/i);
    return plain ? plain[1] : fallback;
  }

  async function followLink(link, newTab) {
    const path = link.getAttribute("href");
    const opened = newTab ? window.open("", "_blank") : null;
    try {
      const response = await window.fetch(path);
      if (!response.ok) {
        let detail = `The file couldn't be made (${response.status}).`;
        try { const data = await response.json(); if (typeof data.detail === "string") detail = data.detail; } catch { /* keep */ }
        throw new Error(detail);
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      if (opened) {
        opened.location.href = href;
      } else {
        const a = document.createElement("a");
        a.href = href;
        a.download = fileName(response, path.split("?")[0].split("/").pop() || "download");
        document.body.append(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(href), 120000);
    } catch (error) {
      if (opened) opened.close();
      if (typeof window.toast === "function") window.toast(error.message);
      else alert(error.message);
    }
  }

  function onLink(event) {
    if (event.defaultPrevented) return;
    if (event.type === "auxclick" && event.button !== 1) return;
    const link = event.target.closest && event.target.closest("a[href]");
    if (!link || !apiPath(link.getAttribute("href"))) return;
    event.preventDefault();
    const newTab = link.target === "_blank" || event.type === "auxclick" || event.metaKey || event.ctrlKey;
    followLink(link, newTab && !link.hasAttribute("download"));
  }
  // Capture phase, so the app's own click handlers (which mark a link as opened) still run.
  document.addEventListener("click", onLink, true);
  document.addEventListener("auxclick", onLink, true);

  window.PortalWeb = { ready, ask };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
