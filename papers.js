/* Step 6, Get the papers: free full texts are downloaded, the rest are sorted with the links to get them.
   Uses the helpers in app.js: $, $$, h, api, apiJson, toast, fmt, state. The work is in portal/fulltext.py. */
(() => {
  const P = { data: null, filter: "all", picked: new Set(), timer: null, active: false, rowFor: null, sourceTouched: false };
  const LABEL = {
    downloaded: "Downloaded", free_online: "Free online", library: "Try the library", request: "Needs a request",
    not_found: "Not found", error: "Couldn't check", skipped: "Not needed", pending: "Not checked yet", checking: "Checking…",
  };
  const ORDER = ["downloaded", "free_online", "library", "request", "not_found", "error", "skipped", "pending", "checking"];
  const HELP_WEB = {
    all: "Downloaded papers are kept with this run in the browser: download them as a ZIP. For the rest, use the links on the right, then drop the PDFs you get into the box below. Click a box above to see one kind.",
    downloaded: "Kept with this run in the browser. Open it to check it's the right paper.",
    free_online: "A free copy is online, but its site doesn't let the web version download it. Open it, save the PDF, and drop it in below.",
  };
  const HELP = {
    all: "Downloaded papers are in the folder. For the rest, use the links on the right, then drop the PDFs you get into the box below. Click a box above to see one kind.",
    downloaded: "Saved in the folder. Open it to check it's the right paper.",
    free_online: "A free copy is online but didn't download by itself. Open it, save the PDF, and drop it in below.",
    library: "No free copy found. Open the database record or the DOI and sign in with your library login. If the library doesn't have it, tick it and mark it Needs a request.",
    request: "Not in your library. Copy the citations for a library request (document delivery or interlibrary loan), or email the author.",
    not_found: "Nothing to look it up by. Search for it by title on Google Scholar.",
    skipped: "Papers you marked as not needed. They are left off the to-get-by-hand sheet in the Excel list.",
    error: "The free sources couldn't be reached. Check your connection and check again.",
  };
  const help = (key) => (WEB && HELP_WEB[key]) || HELP[key] || "";
  const remember = {
    get(key) { try { return localStorage.getItem(key) || ""; } catch { return ""; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window: just not remembered */ } },
  };

  // Links you opened from "Get it", per paper, remembered on this computer for this run's folder.
  const opened = {
    key: "", map: {},
    load(folder) {
      const key = `pp-opened:${folder}`;
      if (key === this.key) return;
      this.key = key;
      try { this.map = JSON.parse(remember.get(key) || "{}"); } catch { this.map = {}; }
    },
    has(id, kind) { return (this.map[id] || []).includes(kind); },
    any(id) { return (this.map[id] || []).length > 0; },
    add(id, kind) {
      const list = this.map[id] || (this.map[id] = []);
      if (!list.includes(kind)) list.push(kind);
      remember.set(this.key, JSON.stringify(this.map));
    },
  };

  // Loading and polling ------------------------------------------------------------------------------------------

  async function enter() {
    P.active = true;
    if (!$("#pp-email").value) $("#pp-email").value = remember.get("pp-email");
    if (!$("#pp-prefix").value) $("#pp-prefix").value = remember.get("pp-prefix");
    await refresh();
  }

  function leave() {
    P.active = false;
    stopPolling();
  }

  async function refresh() {
    try {
      P.data = await apiJson(`/api/papers?session=${state.session}`);
      showError("");
    } catch (error) {
      showError(error.message);
      return;
    }
    render();
    if (P.data.job.running) poll();
  }

  function poll() {
    if (P.timer) return;
    P.timer = setInterval(async () => {
      if (!P.active) return;
      try {
        P.data = await apiJson(`/api/papers?session=${state.session}`);
      } catch {
        return;
      }
      render();
      if (!P.data.job.running) {
        stopPolling();
        const job = P.data.job;
        toast(job.error && !job.checked ? "Couldn't start. See why below the buttons."
          : job.stopped ? `Stopped. ${fmt(job.downloaded)} downloaded so far.`
          : `Done: ${fmt(job.downloaded)} of ${fmt(job.total)} downloaded.`);
      }
    }, 1000);
  }

  function stopPolling() {
    clearInterval(P.timer);
    P.timer = null;
  }

  function showError(message) {
    const node = $("#pp-error");
    node.textContent = message;
    node.hidden = !message;
  }

  // Drawing ------------------------------------------------------------------------------------------------------

  function render() {
    const data = P.data;
    if (!data) return;
    const job = data.job;
    // Which papers
    const counts = data.available;
    $("#pp-n-recommended").textContent = `(${fmt(counts.recommended)})`;
    $("#pp-n-keep").textContent = `(${fmt(counts.keep)})`;
    $("#pp-n-both").textContent = `(${fmt(counts.both)})`;
    const radios = $$("input[name=pp-source]");
    if (!P.sourceTouched) radios.forEach((r) => { r.checked = r.value === data.source; });
    radios.forEach((r) => { r.disabled = job.running || !counts[r.value]; });
    $("#pp-source-note").textContent = !counts.recommended
      ? "No AI recommendations yet. Add the AI's replies in step 5, or get your Keep papers."
      : !counts.keep ? "No papers marked Keep in step 4." : "";
    if (!$("#pp-prefix").value && data.library_prefix) $("#pp-prefix").value = data.library_prefix;

    // Start, stop, progress
    $("#pp-start").disabled = job.running;
    $("#pp-start").textContent = data.papers.length ? "Find and download again" : "Find and download";
    $("#pp-stop").hidden = !job.running;
    const progress = $("#pp-progress");
    const neverStarted = !job.running && job.error && !job.checked;
    progress.hidden = !(job.running || job.total) || neverStarted;
    const share = job.total ? Math.round((job.checked / job.total) * 100) : 0;
    $("#pp-bar-fill").style.width = `${job.running ? share : 100}%`;
    $("#pp-bar").setAttribute("aria-valuemax", String(job.total || 0));
    $("#pp-bar").setAttribute("aria-valuenow", String(job.checked || 0));
    $("#pp-progress-text").textContent = job.running
      ? `Looking… ${fmt(job.checked)} of ${fmt(job.total)} checked · ${fmt(job.downloaded)} downloaded`
      : job.total ? `${job.stopped ? "Stopped" : "Done"}: ${fmt(job.checked)} of ${fmt(job.total)} checked · ${fmt(job.downloaded)} downloaded` : "";
    progress.classList.toggle("is-running", job.running);
    if (job.error && !job.running) {
      const fromChecks = job.checks && job.checks.some((c) => !c.ok) && job.error.startsWith("Couldn't start");
      showError(fromChecks ? "Couldn't start: the free sources couldn't be reached. Why, and what to do, is just above." : job.error);
    }
    $("#pp-warning").textContent = job.warning || "";
    $("#pp-warning").hidden = !job.warning || job.running;
    if (job.checks && job.checks.length && !P.testedHere) renderChecks(job.checks);

    $("#pp-results").hidden = !data.papers.length;
    if (!data.papers.length) return;
    renderTiles();
    $("#pp-folder").textContent = WEB ? "Kept with this run in this browser. Download the ZIP to save them on your computer." : `Saved on this computer in ${data.folder}`;
    $("#pp-read-note").hidden = data.read_pdfs;
    $("#pp-zip").disabled = !(data.counts.downloaded > 0);
    renderInbox();
    renderTable();
  }

  function renderTiles() {
    const counts = P.data.counts;
    const total = P.data.papers.length;
    const tiles = [["all", "All", total], ...ORDER.filter((s) => counts[s]).map((s) => [s, LABEL[s], counts[s]])];
    if (P.filter !== "all" && !counts[P.filter]) P.filter = "all";
    $("#pp-tiles").replaceChildren(...tiles.map(([key, label, n]) => h("button", {
      type: "button", class: `pp-tile pp-tile--${key}${P.filter === key ? " is-on" : ""}`, "aria-pressed": String(P.filter === key),
      title: help(key), onclick: () => { P.filter = key; P.picked.clear(); render(); },
    }, h("span", { class: "pp-tile-n", text: fmt(n) }), h("span", { class: "pp-tile-label", text: label }))));
    $("#pp-help").textContent = help(P.filter);
  }

  function shown() {
    return P.data.papers.filter((p) => P.filter === "all" || p.status === P.filter);
  }

  function renderTable() {
    opened.load(P.data.folder);
    const rows = shown();
    const body = $("#pp-table tbody");
    body.replaceChildren(...rows.map(row));
    syncPicks();
  }

  function external(paperId, kind, href, text, cls = "") {
    const link = h("a", { class: `pp-link ${cls}${opened.has(paperId, kind) ? " is-opened" : ""}`, href, target: "_blank",
      rel: "noopener noreferrer", text });
    const mark = () => {
      opened.add(paperId, kind);
      link.classList.add("is-opened");
      const row = link.closest("tr");
      if (row) row.classList.add("is-opened");
    };
    link.addEventListener("click", mark);
    link.addEventListener("auxclick", mark);  // middle-click opens in a new tab too
    return link;
  }

  function row(paper) {
    const box = h("input", { type: "checkbox", "aria-label": `Tick ${paper.title}` });
    box.checked = P.picked.has(paper.id);
    box.addEventListener("change", () => {
      if (box.checked) P.picked.add(paper.id); else P.picked.delete(paper.id);
      syncPicks();
    });
    box.dataset.id = paper.id;
    const meta = [paper.who, paper.year, paper.journal, paper.doc_type].filter(Boolean).join(" · ");
    const ids = [paper.doi ? `DOI ${paper.doi}` : "", paper.eric ? `ERIC ${paper.eric}` : "", `Row ${paper.id}`].filter(Boolean).join(" · ");
    const links = paper.links || {};
    const get = [];
    const id = paper.id;
    if (paper.file) get.push(external(id, "pdf", `/api/papers/file?session=${state.session}&id=${id}`, "Open PDF", "pp-link--main"));
    if (links.free && paper.status !== "downloaded") get.push(external(id, "free", links.free, "Free copy", paper.status === "free_online" ? "pp-link--main" : ""));
    if (paper.status !== "downloaded") {
      if (links.record) get.push(external(id, "record", links.record, "Database record", paper.status === "library" ? "pp-link--main" : ""));
      if (links.doi) get.push(external(id, "doi", links.doi, "DOI"));
      if (links.eric) get.push(external(id, "eric", links.eric, "ERIC"));
      if (links.scholar) get.push(external(id, "scholar", links.scholar, "Google Scholar", paper.status === "not_found" ? "pp-link--main" : ""));
    }
    const add = h("button", { type: "button", class: "pp-link pp-link--btn", text: paper.file ? "Replace PDF" : "Add PDF",
      title: "Add the PDF you downloaded for this paper", onclick: () => { P.rowFor = paper.id; $("#pp-one").click(); } });
    const cite = h("button", { type: "button", class: `pp-link pp-link--btn${paper.status === "request" ? " pp-link--main" : ""}`, text: "Copy citation",
      onclick: () => copy(paper.citation, "Citation copied.") });
    get.push(add);
    if (paper.status !== "downloaded") get.push(cite);
    const decided = paper.decision ? h("span", { class: `paper-mark paper-mark--${paper.decision}`, text: paper.decision === "keep" ? "Keep" : paper.decision === "maybe" ? "Maybe" : "Reject" }) : null;
    return h("tr", { class: `pp-row pp-row--${paper.status}${opened.any(paper.id) ? " is-opened" : ""}` },
      h("td", { class: "narrow" }, box),
      h("td", { class: "num pp-rank", text: paper.rank ? String(paper.rank) : "–" }),
      h("td", { class: "pp-paper" },
        h("div", { class: "pp-title" }, h("span", { text: paper.title }), decided),
        meta ? h("div", { class: "pp-meta", text: meta }) : null,
        h("div", { class: "pp-ids", text: ids })),
      h("td", { class: "pp-state" },
        h("span", { class: `pp-status pp-status--${paper.status}`, text: paper.status_label }),
        paper.found_at ? h("div", { class: "pp-found", text: paper.found_at }) : null,
        paper.note ? h("div", { class: "pp-note", text: paper.note }) : null),
      h("td", { class: "pp-get" }, h("div", { class: "pp-links" }, ...get)));
  }

  function syncPicks() {
    const visible = new Set(shown().map((p) => p.id));
    for (const id of [...P.picked]) if (!visible.has(id)) P.picked.delete(id);
    const n = P.picked.size;
    const all = $("#pp-all");
    all.checked = n > 0 && n === visible.size;
    all.indeterminate = n > 0 && n < visible.size;
    $("#pp-picked").textContent = n ? `${fmt(n)} ticked` : "Tick papers, or select all";
    const running = P.data && P.data.job.running;
    $$(".pp-bulk [data-mark]").forEach((b) => { b.disabled = !n; });
    $("#pp-recheck").disabled = !n || running;
    $$("#pp-table tbody input[type=checkbox]").forEach((b) => { b.checked = P.picked.has(Number(b.dataset.id)); });
  }

  function renderInbox() {
    const box = $("#pp-inbox");
    const waiting = P.data.inbox || [];
    box.hidden = !waiting.length;
    if (!waiting.length) {
      box.replaceChildren();
      return;
    }
    const open = P.data.papers.filter((p) => !p.file);
    const choices = (guesses) => {
      const seen = new Set(guesses.map((g) => g.id));
      const options = [
        h("option", { value: "", text: "Pick the paper…" }),
        ...guesses.map((g) => h("option", { value: g.id, text: `Best guess: ${g.rank ? `${g.rank}. ` : ""}${g.title}` })),
        ...open.filter((p) => !seen.has(p.id)).map((p) => h("option", { value: p.id, text: `${p.rank ? `${p.rank}. ` : ""}${p.title}` })),
      ];
      return options;
    };
    box.replaceChildren(
      h("p", { class: "pp-inbox-head" }, h("strong", { text: `${waiting.length === 1 ? "1 PDF" : `${waiting.length} PDFs`} couldn't be matched.` }),
        " Pick the paper each one is, or throw it away."),
      ...waiting.map((item) => {
        const select = h("select", { "aria-label": `Paper for ${item.name}` }, ...choices(item.guesses || []));
        const addButton = h("button", { type: "button", class: "btn btn--small", text: "Add", onclick: () => {
          if (!select.value) { toast("Pick the paper first."); return; }
          assign(item.token, Number(select.value));
        } });
        const drop = h("button", { type: "button", class: "btn btn--ghost btn--small", text: "Throw away", onclick: () => assign(item.token, null) });
        return h("div", { class: "pp-inbox-row" }, h("span", { class: "pp-inbox-name", text: item.name }), select, addButton, drop);
      }));
  }

  function renderChecks(checks) {
    // One line per source, then each distinct reason once (three sources failing the same way share one reason).
    const list = $("#pp-checks");
    list.hidden = !checks.length;
    const reasons = [];
    const lines = checks.map((c) => {
      const why = c.unreachable || (!c.ok ? c.detail : "");
      if (why && !reasons.includes(why)) reasons.push(why);
      const short = c.ok ? "reached" : c.unreachable ? "couldn't reach it" : c.detail;
      return h("li", { class: c.ok ? "is-ok" : "is-bad" },
        h("span", { class: "pp-check-mark", "aria-hidden": "true", text: c.ok ? "✓" : "✕" }),
        h("strong", { text: c.source }), h("span", { text: ` ${short}` }));
    });
    const why = reasons.filter((r) => checks.some((c) => c.unreachable === r)).map((r) => h("li", { class: "pp-check-why" },
      h("strong", { text: "Why: " }), h("span", { text: r.charAt(0).toUpperCase() + r.slice(1) + (r.endsWith(".") ? "" : ".") })));
    list.replaceChildren(...lines, ...why);
  }

  async function testConnection() {
    const email = $("#pp-email").value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      $("#pp-email").focus();
      showError("Add your email address first. Unpaywall asks for one.");
      return;
    }
    const button = $("#pp-test");
    button.disabled = true;
    button.textContent = "Testing…";
    showError("");
    try {
      const data = await apiJson("/api/papers/check", { json: { email } });
      P.testedHere = true;
      renderChecks(data.checks);
      const bad = data.checks.filter((c) => !c.ok).length;
      toast(bad ? `${bad} of ${data.checks.length} sources couldn't be reached. See why below the buttons.` : "All three sources can be reached.");
    } catch (error) {
      showError(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Test the connection";
    }
  }

  // Actions -------------------------------------------------------------------------------------------------------

  async function start(ids = []) {
    const email = $("#pp-email").value.trim();
    const prefix = $("#pp-prefix").value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      $("#pp-email").focus();
      showError("Add your email address first. Unpaywall asks for one.");
      return;
    }
    remember.set("pp-email", email);
    remember.set("pp-prefix", prefix);
    const source = ($("input[name=pp-source]:checked") || {}).value || P.data.source;
    showError("");
    $("#pp-start").disabled = true;
    P.testedHere = false;
    try {
      P.data = await apiJson("/api/papers/start", { json: { session: state.session, source, email, library_prefix: prefix, ids } });
      P.sourceTouched = false;
      P.picked.clear();
      render();
      if (P.data.job.running) poll();
      else toast("Every paper on the list is already downloaded.");
    } catch (error) {
      showError(error.message);
      render();
    }
  }

  async function stop() {
    try {
      P.data = await apiJson("/api/papers/stop", { json: { session: state.session } });
      render();
    } catch (error) {
      toast(error.message);
    }
  }

  async function mark(value) {
    const ids = [...P.picked];
    if (!ids.length) return;
    try {
      P.data = await apiJson("/api/papers/mark", { json: { session: state.session, ids, mark: value } });
      P.picked.clear();
      render();
      const what = { request: "Needs a request", skipped: "Not needed" }[value];
      toast(what ? `Marked ${fmt(ids.length)} ${what}.` : `Cleared the mark on ${fmt(ids.length)}.`);
    } catch (error) {
      toast(error.message);
    }
  }

  async function upload(files, paperId = null) {
    const pdfs = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!pdfs.length) {
      toast("Only PDF files can be added.");
      return;
    }
    const form = new FormData();
    form.append("session", state.session);
    if (paperId !== null) form.append("paper", String(paperId));
    pdfs.forEach((f) => form.append("files", f));
    $("#pp-drop").classList.add("is-busy");
    try {
      const response = await api("/api/papers/upload", { form });
      const data = await response.json();
      P.data = data;
      render();
      const parts = [];
      if (data.added.length) parts.push(`Added ${data.added.length === 1 ? "1 PDF" : `${data.added.length} PDFs`}`);
      if (data.waiting) parts.push(`${data.waiting} to match by hand`);
      if (data.refused.length) parts.push(`${data.refused.length} skipped (${data.refused.map((r) => `${r.name}: ${r.why}`).join("; ")})`);
      toast(`${parts.join(" · ")}.`);
    } catch (error) {
      toast(error.message);
    } finally {
      $("#pp-drop").classList.remove("is-busy");
    }
  }

  async function assign(token, paper) {
    try {
      P.data = await apiJson("/api/papers/assign", { json: { session: state.session, token, paper } });
      render();
      toast(paper === null ? "Thrown away." : "Added.");
    } catch (error) {
      toast(error.message);
    }
  }

  async function copy(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      toast("Couldn't copy. Use the Excel list instead.");
    }
  }

  function citations() {
    const papers = P.data.papers;
    const ticked = papers.filter((p) => P.picked.has(p.id));
    const chosen = ticked.length ? ticked : papers.filter((p) => p.status === "request");
    if (!chosen.length) {
      toast("Tick some papers, or mark them Needs a request, first.");
      return;
    }
    copy(chosen.map((p) => p.citation).join("\n\n"), `Copied ${chosen.length === 1 ? "1 citation" : `${chosen.length} citations`}.`);
  }

  function download(path) {
    const link = h("a", { href: `${path}?session=${state.session}` });
    document.body.append(link);
    link.click();
    link.remove();
  }

  async function openFolder() {
    try {
      const response = await api("/api/papers/open-folder", { json: { session: state.session } });
      const data = await response.json();
      toast(`Opened ${data.folder}`);
    } catch (error) {
      toast(error.message);
    }
  }

  // Wiring ---------------------------------------------------------------------------------------------------------

  function wire() {
    $("#pp-start").addEventListener("click", () => start());
    $("#pp-stop").addEventListener("click", stop);
    $("#pp-test").addEventListener("click", testConnection);
    $$("input[name=pp-source]").forEach((r) => r.addEventListener("change", () => { P.sourceTouched = true; }));
    $$(".pp-bulk [data-mark]").forEach((b) => b.addEventListener("click", () => mark(b.dataset.mark)));
    $("#pp-recheck").addEventListener("click", () => start([...P.picked]));
    $("#pp-all").addEventListener("change", (event) => {
      if (event.target.checked) shown().forEach((p) => P.picked.add(p.id)); else P.picked.clear();
      syncPicks();
    });
    $("#pp-zip").addEventListener("click", () => download("/api/papers/zip"));
    $("#pp-xlsx").addEventListener("click", () => download("/api/papers/list.xlsx"));
    $("#pp-copy").addEventListener("click", citations);
    $("#pp-open").addEventListener("click", openFolder);

    const drop = $("#pp-drop");
    const files = $("#pp-files");
    drop.addEventListener("click", () => files.click());
    drop.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); files.click(); }
    });
    drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("is-over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
    drop.addEventListener("drop", (event) => {
      event.preventDefault();
      drop.classList.remove("is-over");
      upload(event.dataTransfer.files);
    });
    files.addEventListener("change", () => { upload(files.files); files.value = ""; });
    const one = $("#pp-one");
    one.addEventListener("change", () => {
      if (one.files.length && P.rowFor !== null) upload(one.files, P.rowFor);
      one.value = "";
      P.rowFor = null;
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
  window.PapersUI = { enter, leave, refresh };
})();
