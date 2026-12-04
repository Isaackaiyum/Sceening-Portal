/* The web version's engine: the portal's Python, run in this background worker with Pyodide.

   It loads Python and the libraries the portal needs, unpacks the portal's own code, and keeps past runs in the
   browser's storage (IndexedDB) under /persist. Each request from the page (bridge.js) is passed to the FastAPI app
   directly, with no web server, and the answer is sent back. */

// Every file of the site sits beside this one (GitHub's upload page takes files, not folders).
const CONFIG_URL = new URL("./config.json", import.meta.url);
let config;
let pyodide;
let handleRequest;
let fsChain = Promise.resolve();
let dirty = false;
let flushTimer = null;

const progress = (text, fraction) => postMessage({ type: "progress", text, fraction });

/* Past runs live in the browser's storage ------------------------------------------------------------------ */

function syncfs(populate) {
  // One sync at a time: IndexedDB writes queued behind each other.
  fsChain = fsChain.then(() => new Promise((resolve) => {
    pyodide.FS.syncfs(populate, (error) => {
      if (error) console.warn("Saving to the browser's storage failed", error);
      resolve();
    });
  }));
  return fsChain;
}

function markDirty(delay = 400) {
  dirty = true;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, delay);
}

function flush() {
  clearTimeout(flushTimer);
  if (!dirty || !pyodide) return fsChain;
  dirty = false;
  return syncfs(false);
}

/* Start-up --------------------------------------------------------------------------------------------------- */

async function start() {
  config = await (await fetch(CONFIG_URL, { cache: "no-cache" })).json();
  if (config.mode === "proxy") {
    // For testing the page and bridge against the desktop app's server: no Pyodide.
    handleRequest = null;
    postMessage({ type: "ready" });
    return;
  }
  const asset = (name) => new URL(`./${name}?v=${config.build}`, import.meta.url).href;
  const indexURL = new URL(config.pyodide, CONFIG_URL).href;

  progress("Starting Python…", 0.04);
  const { loadPyodide } = await import(`${indexURL}pyodide.mjs`);
  // Translations made in the browser are kept in /persist too (translations.sqlite, beside the models folder).
  pyodide = await loadPyodide({ indexURL, env: { PORTAL_HISTORY_DIR: "/persist/history", PORTAL_MODELS_DIR: "/persist/models" } });

  progress("Opening your saved runs…", 0.12);
  pyodide.FS.mkdirTree("/persist");
  pyodide.FS.mount(pyodide.FS.filesystems.IDBFS, {}, "/persist");
  await syncfs(true);

  if (config.packages.length) {
    progress("Loading the text-analysis libraries (the slow part, the first time)…", 0.18);
    let loaded = 0;
    await pyodide.loadPackage(config.packages, {
      messageCallback: (msg) => {
        if (/^Loaded /.test(msg)) {
          loaded += 1;
          progress(`Loading the text-analysis libraries… ${msg.replace(/^Loaded /, "")}`, 0.18 + Math.min(0.5, loaded * 0.06));
        }
      },
      errorCallback: (msg) => console.warn(msg),
    });
  }

  progress("Loading the portal…", 0.72);
  // Wheel names carry their version, so they need no "?v=" (Pyodide wants the URL to end in .whl).
  await pyodide.loadPackage(config.wheels.map((name) => new URL(`./${name}`, import.meta.url).href), { messageCallback: () => {} });
  const unpack = async (name, dir) => {
    const data = await (await fetch(asset(name))).arrayBuffer();
    pyodide.unpackArchive(data, "zip", { extractDir: dir });
  };
  if (config.stubs) await unpack(config.stubs, "/home/pyodide/stubs");
  await unpack("portal.zip", "/home/pyodide/app");

  progress("Starting the portal…", 0.86);
  await pyodide.runPythonAsync(`
import logging, sys
sys.path.insert(0, "/home/pyodide/app")
if ${config.stubs ? "True" : "False"}:
    sys.path.insert(0, "/home/pyodide/stubs")
logging.basicConfig(level=logging.WARNING, format="%(name)s: %(message)s")

from portal import runtime
runtime.patch_for_browser()
from portal.api import app as _portal_app

async def _portal_handle(method, url, headers, body):
    import json
    raw = bytes(body.to_py()) if hasattr(body, "to_py") else b""
    status, out_headers, data = await runtime.handle(_portal_app, method, url, json.loads(headers), raw)
    return status, json.dumps(out_headers), data
`);
  handleRequest = pyodide.globals.get("_portal_handle");
  setInterval(() => { dirty = true; flush(); }, 5000); // also saves what background work wrote
  progress("Ready", 1);
  postMessage({ type: "ready" });
}

/* Requests --------------------------------------------------------------------------------------------------- */

async function answerByProxy(msg) {
  const response = await fetch(new URL(msg.url, config.proxy), {
    method: msg.method, headers: msg.headers, body: msg.body || undefined,
  });
  const headers = [];
  response.headers.forEach((value, key) => headers.push([key, value]));
  const body = await response.arrayBuffer();
  postMessage({ type: "response", id: msg.id, status: response.status, headers, body }, [body]);
}

async function answer(msg) {
  if (config.mode === "proxy") return answerByProxy(msg);
  let status = 500;
  let headers = [["content-type", "application/json"]];
  let body;
  try {
    const result = await handleRequest(msg.method, msg.url, JSON.stringify(msg.headers || []),
      msg.body ? new Uint8Array(msg.body) : undefined);
    const [code, headersJson, data] = result.toJs({ depth: 1 });
    result.destroy();
    status = code;
    headers = JSON.parse(headersJson);
    const view = data.getBuffer("u8");
    body = view.data.slice().buffer;
    view.release();
    data.destroy();
  } catch (error) {
    console.error(error);
    const text = String(error && error.message || error).split("\n").filter(Boolean).slice(-1)[0] || "unknown error";
    body = new TextEncoder().encode(JSON.stringify({ detail: `Something went wrong in the portal: ${text}` })).buffer;
  }
  if (msg.method !== "GET" || /\/api\/papers/.test(msg.url)) markDirty();
  postMessage({ type: "response", id: msg.id, status, headers, body }, [body]);
}

/* Messages from the page ------------------------------------------------------------------------------------ */

const starting = start().catch((error) => {
  console.error(error);
  const text = String(error && error.message || error);
  const offline = /Failed to fetch|NetworkError|Load failed|request failed|Failed to load/i.test(text);
  postMessage({
    type: "failed",
    message: offline
      ? "Its tools couldn't be downloaded. Check your internet connection (and that your network allows "
        + "cdn.jsdelivr.net), then reload the page."
      : "Something went wrong while starting. Reload the page; if it happens again, try another up-to-date browser.",
    details: text.slice(0, 2000),
  });
  throw error;
});

self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type === "flush") {
    dirty = true;
    flush();
    return;
  }
  if (msg.type !== "request") return;
  try {
    await starting;
  } catch {
    const body = new TextEncoder().encode(JSON.stringify({ detail: "The portal didn't start. Reload the page." })).buffer;
    postMessage({ type: "response", id: msg.id, status: 503, headers: [["content-type", "application/json"]], body }, [body]);
    return;
  }
  answer(msg);
};
