/* Search builder: build a Boolean string from the brief, log each try, and learn from the records it brought back.
   Uses the helpers in app.js ($, $$, h, api, apiJson, toast, fmt). Record text reaches the page through
   textContent only. */
"use strict";

(() => {
  const DATABASES = {
    ebsco: "EBSCO (Academic Search, ERIC and others)",
    scopus: "Scopus",
    wos: "Web of Science",
    proquest: "ProQuest",
    pubmed: "PubMed",
  };
  const FIELDS = { TI: "Title", AB: "Abstract", TIAB: "Title or abstract", TIABKW: "Title, abstract or keywords", SU: "Subjects", ALL: "Any field" };
  const BLOCK_FIELDS = ["TI", "TIAB", "AB", "TIABKW", "SU", "ALL"];
  const EXCL_FIELDS = ["TI", "TIAB", "AB"];
  const STEPS_S = ["s-brief", "s-build", "s-check", "s-log"];
  const NAMES = { "s-brief": "Brief", "s-build": "Build", "s-check": "Check results", "s-log": "Log" };
  const VERDICT_ORDER = ["", "best", "good", "too_broad", "too_narrow", "noisy"];

  const S = {
    project: null,
    step: "s-brief",
    attempt: null,
    analysis: null,
    picks: new Map(), // noise word -> {on, field}
    adds: new Map(), // word -> bracket index, or -1 for its own bracket
    typing: false,
    list: [],
  };

  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window */ } },
  };

  /* Mode: Search builder or Screening ------------------------------------------------ */

  function setMode(mode, { remember = true } = {}) {
    const search = mode === "search";
    document.body.dataset.mode = mode;
    $("#search-main").hidden = !search;
    $("#main").hidden = search;
    $("#search-steps").hidden = !search;
    $("#screen-steps").hidden = search;
    $$(".mode-tab").forEach((tab) => {
      const on = tab.dataset.mode === mode;
      tab.classList.toggle("is-active", on);
      tab.setAttribute("aria-current", on ? "page" : "false");
    });
    $("#brand").title = search ? "Back to search step 1" : "Back to step 1";
    if (remember) store.set("portal-mode", mode);
    if (search) {
      go(S.step, { scroll: false });
      updateCount();
    } else {
      if (typeof goStep === "function") goStep(state.step, { scroll: false });
      if (typeof refreshHistory === "function") refreshHistory();
    }
  }

  /* Steps ------------------------------------------------------------------------- */

  function available(id) {
    if (id === "s-brief") return true;
    if (!S.project) return false;
    if (id === "s-check") return (S.project.attempts || []).length > 0;
    return true;
  }

  function go(id, { scroll = true } = {}) {
    if (!available(id)) {
      toast(S.project ? "Log a string first. Its results are checked here." : "Add your brief first.");
      id = S.project ? "s-build" : "s-brief";
    }
    S.step = id;
    for (const step of STEPS_S) $(`#${step}`).classList.toggle("is-current", step === id);
    if (scroll) window.scrollTo({ top: 0, behavior: "auto" });
    if (document.body.dataset.mode === "search" && location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
    if (id === "s-check") enterCheck();
    if (id === "s-log") renderLog();
    if (id === "s-brief") loadRecent();
    if (document.body.dataset.mode === "search" && window.notePage) window.notePage(id);
    footer();
  }

  function footer() {
    const index = STEPS_S.indexOf(S.step);
    const back = $("#s-back");
    const next = $("#s-next");
    const second = $("#s-secondary");
    back.hidden = index === 0;
    second.hidden = true;
    next.hidden = false;
    next.disabled = false;
    const attempts = (S.project && S.project.attempts) || [];
    if (S.step === "s-brief") {
      next.textContent = S.project ? "Next: Build" : "Suggest a search";
      $("#s-summary").textContent = S.project ? `Search: ${S.project.title}` : "Add your brief or type a few lines to begin.";
    } else if (S.step === "s-build") {
      next.textContent = "Log this string";
      second.hidden = !attempts.length;
      second.textContent = "Go to the log";
      $("#s-summary").textContent = S.project
        ? `${attempts.length ? `${attempts.length} string${attempts.length === 1 ? "" : "s"} logged. ` : ""}Try the string in the database, then log it.`
        : "";
    } else if (S.step === "s-check") {
      next.textContent = "Make the next string";
      next.disabled = !S.analysis;
      second.hidden = false;
      second.textContent = "Go to the log";
      $("#s-summary").textContent = S.analysis ? "Tick the words to leave out, then make the next string." : "Add the records this string brought back.";
    } else {
      const best = attempts.find((a) => a.verdict === "best");
      next.textContent = best && best.export ? `Screen the records of string ${best.n}` : "Build another string";
      $("#s-summary").textContent = best ? `String ${best.n} is the best so far.` : "Mark the string you will use as Best so far.";
    }
    $$("#search-steps a").forEach((link) => {
      const id = link.dataset.sstep;
      link.classList.toggle("is-active", id === S.step);
      link.classList.toggle("is-locked", !available(id));
      if (id === S.step) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
  }

  async function onNext() {
    const button = $("#s-next");
    if (S.step === "s-brief") {
      if (S.project && !$("#s-text").value.trim()) return go("s-build");
      const text = $("#s-text").value.trim();
      if (!text) {
        showErr("#s-err", "Choose your brief, or type a few lines about the review.");
        return;
      }
      const form = new FormData();
      form.append("text", text);
      form.append("database", $("#s-db").value);
      await busy(button, () => create(form));
    } else if (S.step === "s-build") {
      await busy(button, logString);
    } else if (S.step === "s-check") {
      await busy(button, makeNext);
    } else {
      const best = (S.project.attempts || []).find((a) => a.verdict === "best");
      if (best && best.export) await openInScreening(best.n);
      else go("s-build");
    }
  }

  async function busy(button, task) {
    button.classList.add("is-busy");
    button.disabled = true;
    try {
      await task();
    } catch (error) {
      toast(error.message);
    } finally {
      button.classList.remove("is-busy");
      button.disabled = false;
      footer();
    }
  }

  function showErr(selector, message) {
    const node = $(selector);
    node.textContent = message;
    node.hidden = !message;
  }

  /* Step 1: brief ------------------------------------------------------------------ */

  async function create(form) {
    showErr("#s-err", "");
    const project = await apiJson("/api/searches", { form });
    adopt(project);
    $("#s-text").value = "";
    toast("Here is a first search from your brief. Edit anything, then try it in the database.");
    go("s-build");
  }

  async function onBriefFile(file) {
    if (!file) return;
    const drop = $("#s-drop .drop");
    drop.classList.add("is-busy");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("database", $("#s-db").value);
      await create(form);
    } catch (error) {
      showErr("#s-err", error.message);
    } finally {
      drop.classList.remove("is-busy");
      $("#s-file").value = "";
    }
  }

  async function loadSample() {
    try {
      adopt(await apiJson("/api/searches/sample", { method: "POST" }));
      go("s-build");
    } catch (error) {
      toast(error.message);
    }
  }

  async function loadRecent() {
    try {
      const data = await apiJson("/api/searches");
      S.list = data.searches;
      S.folder = data.folder;
    } catch {
      return;
    }
    updateCount();
    const recent = S.list.slice(0, 4);
    $("#s-recent").hidden = !recent.length;
    $("#s-recent-list").replaceChildren(...recent.map((item) => h("li", {},
      h("button", { type: "button", class: "link", text: item.title, onclick: () => openProject(item.id) }),
      h("span", { class: "hint", text: ` · ${item.attempts} string${item.attempts === 1 ? "" : "s"}${item.best ? ` · best: string ${item.best}` : ""}` }))));
  }

  function updateCount() {
    if (document.body.dataset.mode !== "search") return;
    const count = $("#history-count");
    count.textContent = String(S.list.length);
    count.hidden = !S.list.length;
  }

  async function openProject(id, step) {
    try {
      adopt(await apiJson(`/api/searches/${id}`));
      closeHistory();
      go(step || ((S.project.attempts || []).length ? "s-log" : "s-build"));
    } catch (error) {
      toast(error.message);
      if (store.get("search-project") === id) store.set("search-project", "");
    }
  }

  function adopt(project) {
    const changed = !S.project || S.project.id !== project.id;
    S.project = project;
    store.set("search-project", project.id);
    if (changed) {
      S.attempt = null;
      S.analysis = null;
    }
    renderBuilder();
    footer();
  }

  /* Step 2: build ------------------------------------------------------------------- */

  function dbOptions(select, value) {
    select.replaceChildren(...Object.entries(DATABASES).map(([key, label]) => h("option", { value: key, text: label, selected: key === value })));
  }

  function renderBuilder() {
    const project = S.project;
    if (!project) return;
    const builder = project.builder;
    const view = project.view;
    dbOptions($("#s-db2"), builder.database);
    if (!S.typing) $("#s-string").value = view.pretty || view.string || "";
    $("#s-build-lead").textContent = `${project.title}. Each bracket is one idea, with its words joined by OR. Brackets are joined by AND. Words to leave out go after NOT.`;
    $("#s-string-note").textContent = builder.mode === "text"
      ? (builder.split ? "You typed this string. The brackets below follow it, so you can edit either." : "You typed this string. It has a shape the brackets cannot show, so edit it here.")
      : "Made from the brackets below. Edit them, or type in this box. Copy gives one line, ready to paste into the database's advanced search.";

    const warn = $("#s-warnings");
    warn.replaceChildren(...(view.warnings || []).map((text) => h("p", { text })));
    if (view.corrected) {
      warn.append(h("p", {}, h("button", { type: "button", class: "btn btn--small", text: "Use the corrected string", onclick: () => saveText(view.corrected) })));
    }
    warn.hidden = !warn.childNodes.length;

    $("#s-others-list").replaceChildren(...Object.entries(view.others || {}).map(([key, text]) => h("div", { class: "s-other" },
      h("div", { class: "s-other-head" }, h("strong", { text: DATABASES[key] }),
        h("button", { type: "button", class: "btn btn--small", text: "Copy", onclick: () => copy(text, DATABASES[key]) })),
      h("pre", { class: "s-pre", text }))));

    renderBlocks();
    renderExclusions();
    const limits = project.limits || [];
    $("#s-limits-card").hidden = !limits.length;
    $("#s-limits").replaceChildren(...limits.map((item) => h("li", { text: item.text })));

    $("#s-versions-card").hidden = !(view.versions || []).length;
    $("#s-versions").replaceChildren(...(view.versions || []).map((version) => h("div", { class: "s-version" },
      h("div", { class: "s-version-head" },
        h("div", {}, h("strong", { text: version.label }), h("p", { class: "hint", text: version.why })),
        h("div", { class: "s-version-tools" },
          h("button", { type: "button", class: "btn btn--small", text: "Copy", onclick: () => copy(version.string) }),
          h("button", { type: "button", class: "btn btn--small", text: "Use this", onclick: () => saveBlocks(version.blocks, version.exclusions) }))),
      h("pre", { class: "s-pre", text: version.pretty }))));

  }

  const clone = (value) => JSON.parse(JSON.stringify(value || []));

  function renderBlocks() {
    const builder = S.project.builder;
    const blocks = builder.blocks || [];
    const holder = $("#s-blocks");
    holder.replaceChildren();
    let shown = 0;
    blocks.forEach((block, index) => {
      if (!block.on) return; // brackets that are switched off are listed together below
      if (shown++ > 0) holder.append(h("div", { class: "s-and", text: "AND" }));
      const save = (change) => {
        const next = clone(blocks);
        change(next[index], next);
        saveBlocks(next, builder.exclusions);
      };
      const input = h("input", { type: "text", placeholder: 'Add a word or "a phrase", Enter to add', "aria-label": `Add a word to ${block.name}` });
      const addWord = () => {
        const words = splitWords(input.value);
        if (!words.length) return;
        save((b) => { for (const w of words) if (!b.terms.includes(w)) b.terms.push(w); });
      };
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); addWord(); } });
      holder.append(h("div", { class: `card s-block${block.on ? "" : " is-off"}` },
        h("div", { class: "s-block-head" },
          h("label", { class: "s-switch", title: block.on ? "Searched. Untick to leave this bracket out." : "Not searched. Tick to add it." },
            h("input", { type: "checkbox", checked: block.on, onchange: (e) => save((b) => { b.on = e.target.checked; }) }),
            h("span", { class: "visually-hidden", text: `Search ${block.name}` })),
          h("input", { type: "text", class: "s-block-name", value: block.name, "aria-label": "Name of this bracket",
            onchange: (e) => save((b) => { b.name = e.target.value.trim() || b.name; }) }),
          h("label", { class: "s-field" }, h("span", { text: "Search in" }),
            h("select", { onchange: (e) => save((b) => { b.field = e.target.value; }) },
              ...BLOCK_FIELDS.map((f) => h("option", { value: f, text: FIELDS[f], selected: f === block.field })))),
          h("button", { type: "button", class: "s-remove", "aria-label": `Remove the ${block.name} bracket`, title: "Remove this bracket",
            onclick: () => save((b, all) => { all.splice(index, 1); }) }, "×")),
        h("div", { class: "chips s-terms" },
          ...block.terms.map((term, t) => h("span", { class: "s-chip" }, h("span", { text: term }),
            h("button", { type: "button", "aria-label": `Remove ${term}`, onclick: () => save((b) => { b.terms.splice(t, 1); }) }, "×"))),
          block.terms.length > 1 ? h("span", { class: "s-or-note", text: `joined by OR` }) : null),
        h("div", { class: "s-add-row" }, input, h("button", { type: "button", class: "btn btn--small", text: "Add", onclick: addWord }))));
    });
    const off = blocks.map((block, index) => ({ block, index })).filter(({ block }) => !block.on);
    if (off.length) {
      holder.append(h("div", { class: "card s-off" },
        h("h3", { text: "Other topics from your brief, not searched" }),
        h("p", { class: "hint", text: "Tick one to add it as another bracket joined with AND. Each AND makes the search narrower." }),
        h("div", { class: "s-off-list" }, ...off.map(({ block, index }) => h("label", { class: "s-off-item" },
          h("input", { type: "checkbox", onchange: () => { const next = clone(blocks); next[index].on = true; saveBlocks(next, builder.exclusions); } }),
          h("strong", { text: block.name }),
          h("span", { class: "s-off-terms", text: block.terms.join(" OR ") }))))));
    }
  }

  function splitWords(value) {
    // Words separated by commas or OR; quoted phrases stay whole.
    return String(value || "").split(/\s*(?:,|\bOR\b)\s*/).map((w) => w.trim()).filter(Boolean)
      .map((w) => (/\s/.test(w) && !/^["{].*["}]$/.test(w) ? `"${w.replace(/"/g, "")}"` : w));
  }

  function renderExclusions() {
    const builder = S.project.builder;
    const items = builder.exclusions || [];
    const save = (change) => {
      const next = clone(items);
      change(next);
      saveBlocks(builder.blocks, next);
    };
    $("#s-excl-list").replaceChildren(...items.map((item, index) => h("span", { class: "s-chip s-chip--drop" },
      h("span", { text: item.term }),
      h("button", { type: "button", class: "s-chip-field", title: "Change where this word is looked for",
        text: { TI: "title", TIAB: "title + abstract", AB: "abstract" }[item.field] || FIELDS[item.field] || item.field,
        onclick: () => save((all) => { all[index].field = EXCL_FIELDS[(EXCL_FIELDS.indexOf(item.field) + 1) % EXCL_FIELDS.length]; }) }),
      h("button", { type: "button", "aria-label": `Stop leaving out ${item.term}`, onclick: () => save((all) => { all.splice(index, 1); }) }, "×"))));
    if (!items.length) $("#s-excl-list").append(h("span", { class: "hint", text: "Nothing yet. Words found in your records are added here from step 3." }));
  }

  let saveTimer;
  async function saveBlocks(blocks, exclusions) {
    S.typing = false;
    await saveBuilder({ mode: "blocks", blocks, exclusions });
  }

  async function saveText(text) {
    S.typing = false;
    await saveBuilder({ mode: "text", text });
  }

  async function saveBuilder(body) {
    if (!S.project) return;
    try {
      const project = await apiJson(`/api/searches/${S.project.id}/builder`, {
        method: "PUT",
        json: { database: $("#s-db2").value || S.project.builder.database, blocks: [], exclusions: [], ...body },
      });
      S.project = project;
      renderBuilder();
      footer();
    } catch (error) {
      toast(error.message);
    }
  }

  function onStringTyped() {
    S.typing = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      await saveBuilder({ mode: "text", text: $("#s-string").value });
    }, 700);
  }

  async function onDatabaseChange(value) {
    const builder = S.project.builder;
    S.typing = false;
    if (builder.mode === "text" && !builder.split) {
      await saveBuilder({ mode: "text", text: builder.text, database: value });
      toast("A typed string stays as you typed it. Its version for each database is under the box.");
    } else {
      await saveBuilder({ mode: "blocks", blocks: builder.blocks, exclusions: builder.exclusions, database: value });
    }
  }

  function addExclusion() {
    const words = splitWords($("#s-excl-input").value);
    if (!words.length) return;
    const builder = S.project.builder;
    const items = clone(builder.exclusions);
    for (const w of words) if (!items.some((e) => e.term.toLowerCase() === w.toLowerCase())) items.push({ term: w, field: $("#s-excl-field").value });
    $("#s-excl-input").value = "";
    saveBlocks(builder.blocks, items);
  }

  function addBlock() {
    const builder = S.project.builder;
    const blocks = clone(builder.blocks);
    blocks.push({ name: "New idea", terms: [], field: "TIAB", on: true });
    saveBlocks(blocks, builder.exclusions).then(() => {
      const names = $$(".s-block-name");
      if (names.length) names[names.length - 1].select();
    });
  }

  async function copy(text, label = "") {
    const line = String(text || "").replace(/\s*\n\s*/g, " ").trim();
    try {
      await navigator.clipboard.writeText(line);
    } catch {
      const area = h("textarea", { value: line });
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    toast(`${label ? `${label} string` : "Search string"} copied. Paste it into the database's advanced search.`);
  }

  async function logString() {
    const project = await apiJson(`/api/searches/${S.project.id}/attempts`, { json: {} });
    S.project = project;
    const latest = project.attempts[project.attempts.length - 1];
    S.attempt = latest.n;
    S.analysis = null;
    toast(`Logged as string ${latest.n}. Run it in the database, then add the number of results and the exported records.`);
    go("s-check");
  }

  /* Step 3: check results ------------------------------------------------------------ */

  function currentAttempt() {
    const attempts = (S.project && S.project.attempts) || [];
    return attempts.find((a) => a.n === S.attempt) || attempts[attempts.length - 1] || null;
  }

  async function enterCheck() {
    const attempts = S.project.attempts || [];
    const attempt = currentAttempt();
    if (!attempt) return;
    S.attempt = attempt.n;
    $("#s-attempt").replaceChildren(...attempts.map((a) => h("option", { value: String(a.n), text: `${a.n}${a.verdict === "best" ? " (best)" : ""}`, selected: a.n === attempt.n })));
    $("#s-attempt-summary").textContent = `Show string ${attempt.n}${attempt.database ? ` (${DATABASES[attempt.database].split(" (")[0]})` : ""}`;
    $("#s-attempt-text").textContent = attempt.string;
    $("#s-results").value = attempt.results ?? "";
    showErr("#s-export-err", "");
    const drop = $("#s-export-drop .drop");
    drop.classList.toggle("is-loaded", !!attempt.export);
    $("#s-export-drop .drop-empty").replaceChildren(...(attempt.export
      ? [h("strong", { text: attempt.export.name }), h("span", { class: "drop-meta", text: ` · ${fmt(attempt.export.records)} records. Choose another file to replace it.` })]
      : [h("strong", { text: "Choose the CSV" }), " or drop it here"]));
    if (attempt.export) {
      if (!S.analysis || S.analysis.attempt !== attempt.n) {
        try {
          const analysis = await apiJson(`/api/searches/${S.project.id}/attempts/${attempt.n}/analysis`);
          setAnalysis(analysis, attempt.n);
        } catch (error) {
          toast(error.message);
        }
      } else {
        renderAnalysis();
      }
    } else {
      S.analysis = null;
      $("#s-analysis").hidden = true;
    }
    footer();
  }

  async function uploadExport(files) {
    if (!files || !files.length) return;
    const attempt = currentAttempt();
    const drop = $("#s-export-drop .drop");
    drop.classList.add("is-busy");
    showErr("#s-export-err", "");
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const data = await apiJson(`/api/searches/${S.project.id}/attempts/${attempt.n}/export`, { form });
      S.project = data.project;
      setAnalysis(data.analysis, attempt.n);
      await enterCheck();
    } catch (error) {
      showErr("#s-export-err", error.message);
    } finally {
      drop.classList.remove("is-busy");
      $("#s-export").value = "";
    }
  }

  async function useSampleExport() {
    const attempt = currentAttempt();
    if (!attempt) return;
    const drop = $("#s-export-drop .drop");
    drop.classList.add("is-busy");
    showErr("#s-export-err", "");
    try {
      const data = await apiJson(`/api/searches/${S.project.id}/attempts/${attempt.n}/sample-export`, { method: "POST" });
      S.project = data.project;
      setAnalysis(data.analysis, attempt.n);
      await enterCheck();
    } catch (error) {
      showErr("#s-export-err", error.message);
    } finally {
      drop.classList.remove("is-busy");
    }
  }

  function setAnalysis(analysis, n) {
    S.analysis = { ...analysis, attempt: n };
    const themeWords = (analysis.word_themes || []).flatMap((t) => t.words);
    S.picks = new Map([...(analysis.noise_words || []), ...(analysis.unclear_words || []), ...themeWords]
      .map((w) => [w.term, { on: !!w.tick, field: w.field }]));
    S.adds = new Map();
    renderAnalysis();
    preview();
  }

  function renderAnalysis() {
    const a = S.analysis;
    $("#s-analysis").hidden = !a;
    if (!a) return;
    const tiles = [
      ["", "Downloaded", a.total],
      ["on_topic", "Look on-topic", a.on_topic],
      ["unclear", "Unclear", a.unclear],
      ["noise", "Look like noise", a.noise],
    ];
    $("#s-tiles").replaceChildren(...tiles.map(([label, name, value]) => h("button", {
      type: "button", class: `s-tile s-tile--${label || "all"}`, "aria-expanded": "false",
      onclick: (event) => toggleTilePapers(event.currentTarget, label, name),
    }, h("span", { class: "s-tile-num", text: fmt(value) }), h("span", { class: "s-tile-label", text: name }),
      a.total && label ? h("span", { class: "s-tile-share", text: `${Math.round((100 * value) / a.total)}%` }) : null)));
    $("#s-tile-papers").replaceChildren();

    const notes = [...(a.warnings || []), ...(a.diagnostics || [])];
    $("#s-diagnostics").replaceChildren(...notes.map((text) => h("p", { text })));
    $("#s-diagnostics").hidden = !notes.length;

    const noiseWords = a.noise_words || [];
    const unclearWords = a.unclear_words || [];
    const wordThemes = a.word_themes || [];
    const total = noiseWords.length + unclearWords.length + wordThemes.reduce((n, t) => n + t.words.length, 0);
    $("#s-noise-count").textContent = total ? `${total} found` : "";
    wordTable("noise", noiseWords, "No word stands out on the records that look unlike your brief.");
    $("#s-unclear-head").hidden = !unclearWords.length;
    $("#s-unclear").hidden = !unclearWords.length;
    wordTable("unclear", unclearWords, "");
    $("#s-themes-head").hidden = !wordThemes.length;
    $("#s-themes").hidden = !wordThemes.length;
    themeTable(wordThemes);

    const blocks = (currentAttempt() && currentAttempt().blocks) || [];
    $("#s-adds-card").hidden = !(a.additions || []).length;
    $("#s-adds").replaceChildren(...(a.additions || []).map((add) => {
      const select = h("select", { "aria-label": `Add ${add.term} to`, onchange: (e) => {
        if (e.target.value === "") S.adds.delete(add.term);
        else S.adds.set(add.term, Number(e.target.value));
        preview();
      } },
        h("option", { value: "", text: "Do not add" }),
        ...blocks.map((b, i) => h("option", { value: String(i), text: `Add to ${b.name}` })),
        h("option", { value: "-1", text: "Add as its own bracket" }));
      const papersRow = h("div", { class: "s-add-papers", hidden: true });
      const toggle = h("button", { type: "button", class: "s-expand", "aria-expanded": "false", title: "Show the papers" },
        h("span", { class: "s-caret", "aria-hidden": "true" }), h("span", { text: add.term }));
      toggle.addEventListener("click", () => togglePapers(toggle, papersRow, { term: add.term, field: "TISU" }, papersRow));
      return h("div", { class: "s-add" },
        h("div", { class: "s-add-main" }, toggle,
          h("span", { class: "hint", text: ` ${fmt(add.papers)} papers${add.in_brief ? " · in your brief" : ""}` }), select),
        papersRow);
    }));
    footer();
  }

  const FIELD_LABELS = { TI: "Title", TIAB: "Title + abstract", AB: "Abstract" };

  // One table of words to leave out, with a tick box and a field for each word, and both for all of them at once.
  function wordTable(kind, words, empty) {
    const body = $(`#s-${kind} tbody`);
    const all = $(`#s-${kind}-all`);
    const fieldAll = $(`#s-${kind}-field`);
    $(`#s-${kind}-n`).textContent = words.length ? `· ${words.length}` : "";
    body.replaceChildren();
    const rows = [];
    const syncAll = () => {
      const on = rows.filter((r) => r.pick.on).length;
      all.checked = rows.length > 0 && on === rows.length;
      all.indeterminate = on > 0 && on < rows.length;
      all.disabled = !rows.length;
    };
    if (!words.length && empty) body.append(h("tr", {}, h("td", { colSpan: 5, class: "empty", text: empty })));
    for (const word of words) {
      const pick = S.picks.get(word.term) || { on: !!word.tick, field: word.field };
      S.picks.set(word.term, pick);
      const papersRow = h("tr", { class: "s-papers-row", hidden: true }, h("td", { colSpan: 5 }));
      const toggle = h("button", { type: "button", class: "s-expand", "aria-expanded": "false", title: "Show the papers" },
        h("span", { class: "s-caret", "aria-hidden": "true" }), h("span", { text: word.term }));
      toggle.addEventListener("click", () => togglePapers(toggle, papersRow.firstChild, { term: word.term, field: "TISU" }, papersRow));
      const box = h("input", { type: "checkbox", checked: pick.on, "aria-label": `Leave out ${word.term}` });
      const select = h("select", { "aria-label": `Where to look for ${word.term}` },
        ...EXCL_FIELDS.map((f) => h("option", { value: f, text: FIELD_LABELS[f], selected: f === pick.field })));
      const row = h("tr", { class: pick.on ? "is-picked" : "" },
        h("td", { class: "narrow" }, box),
        h("td", {}, toggle, word.words && word.words.length > 1 ? h("span", { class: "hint s-words", text: ` (${word.words.join(", ")})` }) : null,
          word.same && word.same.length ? h("span", { class: "s-same", text: `Also on the same papers: ${word.same.join(", ")}` }) : null,
          kind === "unclear" && word.unclear ? h("span", { class: "s-same", text: `On ${fmt(word.unclear)} of the unclear papers` }) : null),
        h("td", { class: "num", text: fmt(word.papers) }),
        h("td", { class: `num${word.on_topic ? " warn-count" : ""}`, text: fmt(word.on_topic) }),
        h("td", {}, select));
      const entry = { pick, box, select, row };
      box.addEventListener("change", () => { pick.on = box.checked; row.classList.toggle("is-picked", pick.on); syncAll(); preview(); });
      select.addEventListener("change", () => { pick.field = select.value; preview(); });
      rows.push(entry);
      body.append(row, papersRow);
    }
    all.onchange = () => {
      for (const r of rows) {
        r.pick.on = all.checked;
        r.box.checked = all.checked;
        r.row.classList.toggle("is-picked", all.checked);
      }
      syncAll();
      preview();
    };
    fieldAll.replaceChildren(h("option", { value: "", text: "Field: change all" }),
      ...EXCL_FIELDS.map((f) => h("option", { value: f, text: `All to ${FIELD_LABELS[f].toLowerCase()}` })));
    fieldAll.disabled = !rows.length;
    fieldAll.onchange = () => {
      const value = fieldAll.value;
      if (!value) return;
      for (const r of rows) {
        r.pick.field = value;
        r.select.value = value;
      }
      fieldAll.value = "";
      preview();
    };
    syncAll();
  }

  // Themes: one row per theme (tick it to leave out all its words, set one field for all of them), opening to one row
  // per word with its own tick and field.
  function themeTable(themes) {
    const body = $("#s-themes tbody");
    const all = $("#s-themes-all");
    const fieldAll = $("#s-themes-field");
    $("#s-themes-n").textContent = themes.length ? `· ${themes.length}` : "";
    body.replaceChildren();
    const groups = [];
    const syncAll = () => {
      const words = groups.flatMap((g) => g.rows);
      const on = words.filter((r) => r.pick.on).length;
      all.checked = words.length > 0 && on === words.length;
      all.indeterminate = on > 0 && on < words.length;
      all.disabled = !words.length;
      for (const g of groups) {
        const count = g.rows.filter((r) => r.pick.on).length;
        g.box.checked = count > 0 && count === g.rows.length;
        g.box.indeterminate = count > 0 && count < g.rows.length;
        g.head.classList.toggle("is-picked", count > 0);
      }
    };
    const setRow = (r, on) => {
      r.pick.on = on;
      r.box.checked = on;
      r.row.classList.toggle("is-picked", on);
    };
    for (const theme of themes) {
      const box = h("input", { type: "checkbox", "aria-label": `Leave out every word of the theme ${theme.name}` });
      const fieldSelect = h("select", { "aria-label": `Field for every word of ${theme.name}` },
        h("option", { value: "", text: "Field: all words" }),
        ...EXCL_FIELDS.map((f) => h("option", { value: f, text: FIELD_LABELS[f] })));
      const openWords = h("button", { type: "button", class: "s-expand", "aria-expanded": "false", title: "Show the words one by one" },
        h("span", { class: "s-caret", "aria-hidden": "true" }), h("span", { class: "s-theme-name", text: theme.name }));
      const papersRow = h("tr", { class: "s-papers-row", hidden: true }, h("td", { colSpan: 5 }));
      const papersButton = h("button", { type: "button", class: "src-btn src-btn--small s-theme-papers", "aria-expanded": "false" },
        h("span", { text: "Papers" }), h("span", { class: "chev", "aria-hidden": "true" }));
      papersButton.addEventListener("click", () => togglePapers(papersButton, papersRow.firstChild,
        { terms: theme.words.map((w) => w.term).join("|"), field: "TIABSU" }, papersRow));
      const head = h("tr", { class: "s-theme-row" },
        h("td", { class: "narrow" }, box),
        h("td", {},
          h("div", { class: "s-theme-line" }, openWords, papersButton),
          h("span", { class: "s-same", text: theme.words.map((w) => w.term).join(", ") }),
          theme.examples && theme.examples.length ? h("span", { class: "s-same", text: `Seen as ${theme.examples.map((p) => `“${p}”`).join(", ")}` }) : null),
        h("td", { class: "num", text: fmt(theme.papers) }),
        h("td", { class: `num${theme.on_topic ? " warn-count" : ""}`, text: fmt(theme.on_topic) }),
        h("td", {}, fieldSelect));
      body.append(head, papersRow);
      const group = { box, head, rows: [] };
      for (const word of theme.words) {
        const pick = S.picks.get(word.term) || { on: !!word.tick, field: word.field };
        S.picks.set(word.term, pick);
        const wordBox = h("input", { type: "checkbox", checked: pick.on, "aria-label": `Leave out ${word.term}` });
        const select = h("select", { "aria-label": `Where to look for ${word.term}` },
          ...EXCL_FIELDS.map((f) => h("option", { value: f, text: FIELD_LABELS[f], selected: f === pick.field })));
        const wordPapers = h("tr", { class: "s-papers-row", hidden: true }, h("td", { colSpan: 5 }));
        const toggle = h("button", { type: "button", class: "s-expand", "aria-expanded": "false", title: "Show the papers" },
          h("span", { class: "s-caret", "aria-hidden": "true" }), h("span", { text: word.term }));
        toggle.addEventListener("click", () => togglePapers(toggle, wordPapers.firstChild, { term: word.term, field: "TIABSU" }, wordPapers));
        const row = h("tr", { class: `s-theme-word${pick.on ? " is-picked" : ""}`, hidden: true },
          h("td", { class: "narrow" }, wordBox),
          h("td", {}, toggle),
          h("td", { class: "num", text: fmt(word.papers) }),
          h("td", { class: "num" }),
          h("td", {}, select));
        const entry = { pick, box: wordBox, select, row, papers: wordPapers };
        wordBox.addEventListener("change", () => { setRow(entry, wordBox.checked); syncAll(); preview(); });
        select.addEventListener("change", () => { pick.field = select.value; preview(); });
        group.rows.push(entry);
        body.append(row, wordPapers);
      }
      box.addEventListener("change", () => { group.rows.forEach((r) => setRow(r, box.checked)); syncAll(); preview(); });
      fieldSelect.addEventListener("change", () => {
        if (!fieldSelect.value) return;
        group.rows.forEach((r) => { r.pick.field = fieldSelect.value; r.select.value = fieldSelect.value; });
        fieldSelect.value = "";
        preview();
      });
      openWords.addEventListener("click", () => {
        const open = openWords.getAttribute("aria-expanded") !== "true";
        openWords.setAttribute("aria-expanded", String(open));
        group.rows.forEach((r) => {
          r.row.hidden = !open;
          if (!open) r.papers.hidden = true;
        });
      });
      groups.push(group);
    }
    all.onchange = () => {
      groups.forEach((g) => g.rows.forEach((r) => setRow(r, all.checked)));
      syncAll();
      preview();
    };
    fieldAll.replaceChildren(h("option", { value: "", text: "Field: change all" }),
      ...EXCL_FIELDS.map((f) => h("option", { value: f, text: `All to ${FIELD_LABELS[f].toLowerCase()}` })));
    fieldAll.disabled = !groups.length;
    fieldAll.onchange = () => {
      const value = fieldAll.value;
      if (!value) return;
      groups.forEach((g) => g.rows.forEach((r) => { r.pick.field = value; r.select.value = value; }));
      fieldAll.value = "";
      preview();
    };
    syncAll();
  }

  async function togglePapers(button, target, query, container) {
    const open = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(open));
    container.hidden = !open;
    if (!open) return;
    target.replaceChildren(h("p", { class: "hint", text: "Loading the papers…" }));
    try {
      const params = new URLSearchParams({ ...query, limit: "60" });
      const data = await apiJson(`/api/searches/${S.project.id}/attempts/${S.analysis.attempt}/papers?${params}`);
      target.replaceChildren(paperList(data));
    } catch (error) {
      target.replaceChildren(h("p", { class: "error", text: error.message }));
    }
  }

  async function toggleTilePapers(button, label, name) {
    const open = button.getAttribute("aria-expanded") !== "true";
    $$(".s-tile").forEach((tile) => tile.setAttribute("aria-expanded", "false"));
    const holder = $("#s-tile-papers");
    if (!open) {
      holder.replaceChildren();
      return;
    }
    button.setAttribute("aria-expanded", "true");
    holder.replaceChildren(h("p", { class: "hint", text: "Loading the papers…" }));
    try {
      const params = new URLSearchParams({ label, limit: "100" });
      const data = await apiJson(`/api/searches/${S.project.id}/attempts/${S.analysis.attempt}/papers?${params}`);
      holder.replaceChildren(h("div", { class: "card s-tile-list" }, h("h3", { text: `${name}: ${fmt(data.total)} papers` }), paperList(data)));
    } catch (error) {
      holder.replaceChildren(h("p", { class: "error", text: error.message }));
    }
  }

  const LABELS = { on_topic: "Looks on-topic", unclear: "Unclear", noise: "Looks like noise" };

  function paperList(data) {
    if (!data.papers.length) return h("p", { class: "hint", text: "No papers." });
    const list = h("ol", { class: "paper-list" }, ...data.papers.map((paper) => h("li", {},
      h("details", {},
        h("summary", {}, h("span", { class: "paper-title", text: paper.title || "(no title)" }),
          h("span", { class: "paper-meta", text: ` ${paper.year || ""}` }),
          h("span", { class: `paper-tag paper-tag--${paper.label}`, text: LABELS[paper.label] || "" })),
        h("p", { class: "paper-abstract", text: paper.abstract || "No abstract in the file." })))));
    const more = data.total > data.papers.length ? h("p", { class: "hint", text: `Showing ${data.papers.length} of ${fmt(data.total)}. Papers that look on-topic come first.` }) : null;
    return h("div", { class: "paper-box" }, list, more);
  }

  let previewTimer;
  function preview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const exclude = chosenExclusions();
      const node = $("#s-effect");
      if (!exclude.length) {
        node.textContent = "Nothing ticked. Tick the words to leave out of the next string.";
        return;
      }
      try {
        const data = await apiJson(`/api/searches/${S.project.id}/attempts/${S.analysis.attempt}/refine`, { json: { exclude, add: chosenAdds(), apply: false } });
        const e = data.effect;
        node.replaceChildren(
          h("strong", { text: `Leaving out ${exclude.length} word${exclude.length === 1 ? "" : "s"} removes ${fmt(e.removed)} of the ${fmt(e.downloaded)} records here.` }),
          ` ${fmt(e.removed_noise)} of them look like noise and ${fmt(e.removed_on_topic)} look on-topic.`,
          e.removed_on_topic ? " Open the words with a number under Look on-topic to check what would be lost." : "");
      } catch (error) {
        node.textContent = error.message;
      }
    }, 300);
  }

  function chosenExclusions() {
    return [...S.picks.entries()].filter(([, pick]) => pick.on).map(([term, pick]) => ({ term, field: pick.field }));
  }

  function chosenAdds() {
    return [...S.adds.entries()].map(([term, block]) => ({ term, block }));
  }

  async function makeNext() {
    const attempt = currentAttempt();
    const exclude = chosenExclusions();
    const add = chosenAdds();
    if (!exclude.length && !add.length) {
      toast("Tick at least one word to leave out, or choose a word to add.");
      return;
    }
    const data = await apiJson(`/api/searches/${S.project.id}/attempts/${attempt.n}/refine`, { json: { exclude, add, apply: true } });
    S.project = data.project;
    S.typing = false;
    renderBuilder();
    toast(`The next string is in Build with ${exclude.length ? `${exclude.length} new exclusion${exclude.length === 1 ? "" : "s"}` : ""}${exclude.length && add.length ? " and " : ""}${add.length ? `${add.length} new word${add.length === 1 ? "" : "s"}` : ""}. Try it in the database, then log it.`);
    go("s-build");
  }

  /* Step 4: log ------------------------------------------------------------------- */

  async function patch(n, body) {
    try {
      S.project = await apiJson(`/api/searches/${S.project.id}/attempts/${n}`, { method: "PATCH", json: body });
      renderLog();
      footer();
    } catch (error) {
      toast(error.message);
    }
  }

  function estimateBar(estimate) {
    if (!estimate || !estimate.total) return h("span", { class: "hint", text: "No records added" });
    const part = (value, kind) => h("span", { class: `s-bar-${kind}`, style: `width:${(100 * value) / estimate.total}%` });
    return h("div", { class: "s-estimate" },
      h("div", { class: "s-bar", title: `${estimate.on_topic} look on-topic, ${estimate.unclear} unclear, ${estimate.noise} look like noise` },
        part(estimate.on_topic, "on"), part(estimate.unclear, "unclear"), part(estimate.noise, "noise")),
      h("span", { class: "s-estimate-text", text: `${fmt(estimate.on_topic)} on-topic · ${fmt(estimate.unclear)} unclear · ${fmt(estimate.noise)} noise` }));
  }

  function longDay(value) {
    // "2026-12-04" as "4 Dec 2026"; anything else as it was typed.
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!m) return value || "";
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  function renderLog() {
    if (!S.project) return;
    const attempts = [...(S.project.attempts || [])].reverse();
    const verdicts = S.project.verdicts || {};
    $("#s-log-empty").hidden = !!attempts.length;
    const list = $("#s-loglist");
    list.replaceChildren();
    for (const attempt of attempts) {
      // One compact card per string: what it is, what it found, your verdict and notes, then what to do next.
      const changes = attempt.changes || {};
      const changed = [
        changes.added && changes.added.length ? `Added ${changes.added.join(", ")}` : "",
        changes.removed && changes.removed.length ? `Removed ${changes.removed.join(", ")}` : "",
      ].filter(Boolean).join(". ");
      const db = DATABASES[attempt.database] ? DATABASES[attempt.database].split(" (")[0] : "";
      const results = h("input", { type: "number", min: "0", class: "s-number s-number--small", value: attempt.results ?? "", placeholder: "—",
        "aria-label": `Results for string ${attempt.n}`,
        onchange: (e) => patch(attempt.n, e.target.value === "" ? { clear_results: true } : { results: Number(e.target.value) }) });
      const notes = h("textarea", { class: "s-notes", rows: 1, value: attempt.notes || "", placeholder: "Your evaluation: what worked, what leaked in",
        "aria-label": `Evaluation of string ${attempt.n}`, onchange: (e) => patch(attempt.n, { notes: e.target.value }) });
      const verdict = h("select", { class: "s-verdict", "aria-label": `Verdict for string ${attempt.n}`, onchange: (e) => patch(attempt.n, { verdict: e.target.value }) },
        ...VERDICT_ORDER.map((key) => h("option", { value: key, text: verdicts[key] || key, selected: (attempt.verdict || "") === key })));
      list.append(h("article", { class: `s-entry s-entry--${attempt.verdict || "none"}` },
        h("header", { class: "s-entry-head" },
          h("div", { class: "s-entry-title" },
            h("strong", { text: `String ${attempt.n}` }),
            h("span", { class: "s-entry-meta", text: [db, longDay(attempt.date)].filter(Boolean).join(" · ") })),
          verdict),
        h("div", { class: "s-entry-found" },
          h("label", { class: "s-entry-results" }, h("span", { text: "Results" }), results),
          attempt.estimate ? estimateBar(attempt.estimate) : h("span", { class: "s-entry-none", text: "No records added yet" })),
        h("details", { class: "s-entry-string" },
          h("summary", {}, h("span", { text: "Show the string" }), changed ? h("span", { class: "s-entry-changed", text: changed }) : null),
          h("div", { class: "s-detail-tools" }, h("button", { type: "button", class: "btn btn--small", text: "Copy", onclick: () => copy(attempt.string) })),
          h("pre", { class: "s-pre", text: attempt.string }),
          attempt.from_export && attempt.from_export.length ? h("p", { class: "hint", text: `Exclusions picked from the records of the string before: ${attempt.from_export.join(", ")}.` }) : null),
        notes,
        h("div", { class: "s-row-actions" },
          h("button", { type: "button", class: "btn btn--small", text: attempt.export ? "Check results" : "Add records", onclick: () => { S.attempt = attempt.n; S.analysis = null; go("s-check"); } }),
          h("button", { type: "button", class: "btn btn--small", text: "Edit in Build", onclick: () => loadIntoBuilder(attempt.n) }),
          attempt.export ? h("button", { type: "button", class: "btn btn--small btn--primary", text: "Screen these records", onclick: () => openInScreening(attempt.n) }) : null,
          h("span", { class: "s-row-gap" }),
          deleteButton(attempt.n))));
    }
  }

  function deleteButton(n) {
    const button = h("button", { type: "button", class: "btn btn--small btn--danger-ghost", text: "Delete" });
    let armed = false;
    button.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        button.textContent = "Click again to delete";
        button.classList.add("is-armed");
        setTimeout(() => { armed = false; button.textContent = "Delete"; button.classList.remove("is-armed"); }, 4000);
        return;
      }
      try {
        S.project = await apiJson(`/api/searches/${S.project.id}/attempts/${n}`, { method: "DELETE" });
        if (S.attempt === n) { S.attempt = null; S.analysis = null; }
        renderLog();
        footer();
      } catch (error) {
        toast(error.message);
      }
    });
    return button;
  }

  async function loadIntoBuilder(n) {
    try {
      S.project = await apiJson(`/api/searches/${S.project.id}/attempts/${n}/load`, { method: "POST" });
      S.typing = false;
      renderBuilder();
      toast(`String ${n} is in Build. Change it, then log it as a new string.`);
      go("s-build");
    } catch (error) {
      toast(error.message);
    }
  }

  async function openInScreening(n) {
    try {
      const data = await apiJson("/api/load-from-search", { json: { session: state.session, search: S.project.id, attempt: n } });
      setMode("screening");
      applyRequirements(data.requirements);
      applyDataset(data.dataset);
      showError("#err-req", "");
      showError("#err-data", "");
      goStep("step-files");
      await analyze();
      toast(`Opened the brief and the records of string ${n}. Check the filters and topics, then run the screening.`);
    } catch (error) {
      toast(error.message);
    }
  }

  function download(path) {
    const link = h("a", { href: path, download: "" });
    document.body.append(link);
    link.click();
    link.remove();
  }

  /* Searches drawer ---------------------------------------------------------------- */

  let returnFocus = null;
  async function openHistory() {
    returnFocus = document.activeElement;
    $("#s-history-panel").hidden = false;
    $("#history-backdrop").hidden = false;
    document.body.classList.add("drawer-open");
    await loadRecent();
    renderHistory();
    $("#s-history-close").focus();
  }

  function closeHistory() {
    if ($("#s-history-panel").hidden) return;
    $("#s-history-panel").hidden = true;
    $("#history-backdrop").hidden = true;
    document.body.classList.remove("drawer-open");
    if (returnFocus && returnFocus.focus) returnFocus.focus();
  }

  function renderHistory() {
    $("#s-history-empty").hidden = !!S.list.length;
    $("#s-history-folder").textContent = WEB ? KEPT_IN_BROWSER : S.folder ? `Saved in ${S.folder}` : "";
    $("#s-history-list").replaceChildren(...S.list.map((item) => {
      const remove = h("button", { type: "button", class: "btn btn--small btn--danger-ghost", text: "Delete" });
      let armed = false;
      remove.addEventListener("click", async () => {
        if (!armed) {
          armed = true;
          remove.textContent = "Click again";
          remove.classList.add("is-armed");
          return;
        }
        await api(`/api/searches/${item.id}`, { method: "DELETE" });
        if (S.project && S.project.id === item.id) { S.project = null; store.set("search-project", ""); go("s-brief"); }
        await loadRecent();
        renderHistory();
      });
      const when = item.updated ? new Date(item.updated).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
      return h("li", { class: `history-item${S.project && S.project.id === item.id ? " is-current" : ""}` },
        h("div", { class: "history-main" },
          h("strong", { class: "history-title", text: item.title }),
          h("span", { class: "history-meta", text: `${item.brief || "Typed brief"} · ${when}` }),
          h("span", { class: "history-meta", text: `${item.attempts} string${item.attempts === 1 ? "" : "s"} logged${item.best ? ` · best: string ${item.best}${item.best_results != null ? ` (${fmt(item.best_results)} results)` : ""}` : ""}` })),
        h("div", { class: "history-actions" },
          h("button", { type: "button", class: "btn btn--small btn--primary", text: "Open", onclick: () => openProject(item.id) }),
          h("button", { type: "button", class: "btn btn--small", text: "Audit trail", onclick: () => download(`/api/searches/${item.id}/trail`) }),
          h("button", { type: "button", class: "btn btn--small", text: "Log (Excel)", onclick: () => download(`/api/searches/${item.id}/tracker.xlsx`) }),
          remove));
    }));
  }

  async function clearAll(button) {
    if (!button.classList.contains("is-armed")) {
      button.classList.add("is-armed");
      button.textContent = "Click again to delete every search";
      setTimeout(() => { button.classList.remove("is-armed"); button.textContent = "Clear all"; }, 4000);
      return;
    }
    await api("/api/searches", { method: "DELETE" });
    S.project = null;
    store.set("search-project", "");
    button.classList.remove("is-armed");
    button.textContent = "Clear all";
    await loadRecent();
    renderHistory();
    go("s-brief");
  }

  /* Wiring -------------------------------------------------------------------------- */

  function wire() {
    dbOptions($("#s-db"), "ebsco");
    $("#s-excl-field").replaceChildren(...EXCL_FIELDS.map((f) => h("option", { value: f, text: { TI: "Title", TIAB: "Title + abstract", AB: "Abstract" }[f] })));
    $$(".mode-tab").forEach((tab) => tab.addEventListener("click", () => setMode(tab.dataset.mode)));
    $$("#search-steps a").forEach((link) => link.addEventListener("click", (event) => { event.preventDefault(); go(link.dataset.sstep); }));
    $("#s-back").addEventListener("click", () => go(STEPS_S[Math.max(0, STEPS_S.indexOf(S.step) - 1)]));
    $("#s-next").addEventListener("click", onNext);
    $("#s-secondary").addEventListener("click", () => go("s-log"));
    $("#s-file").addEventListener("change", (e) => onBriefFile(e.target.files[0]));
    const drop = $("#s-drop");
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("is-over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("is-over"); onBriefFile(e.dataTransfer.files[0]); });
    const exportDrop = $("#s-export-drop");
    exportDrop.addEventListener("dragover", (e) => { e.preventDefault(); exportDrop.classList.add("is-over"); });
    exportDrop.addEventListener("dragleave", () => exportDrop.classList.remove("is-over"));
    exportDrop.addEventListener("drop", (e) => { e.preventDefault(); exportDrop.classList.remove("is-over"); uploadExport(e.dataTransfer.files); });
    $("#s-export").addEventListener("change", (e) => uploadExport(e.target.files));
    $("#s-sample-export").addEventListener("click", useSampleExport);
    $("#s-sample").addEventListener("click", loadSample);
    $("#s-all-history").addEventListener("click", openHistory);
    $("#s-string").addEventListener("input", onStringTyped);
    $("#s-string").addEventListener("blur", () => { S.typing = false; });
    $("#s-copy").addEventListener("click", () => copy(S.project ? S.project.view.string : $("#s-string").value));
    $("#s-db2").addEventListener("change", (e) => onDatabaseChange(e.target.value));
    $("#s-excl-add").addEventListener("click", addExclusion);
    $("#s-excl-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addExclusion(); } });
    $("#s-add-block").addEventListener("click", addBlock);
    $("#s-reset").addEventListener("click", () => saveBuilder({ reset: true }));
    $("#s-attempt").addEventListener("change", (e) => { S.attempt = Number(e.target.value); S.analysis = null; enterCheck(); });
    $("#s-results").addEventListener("change", (e) => {
      const attempt = currentAttempt();
      if (attempt) patch(attempt.n, e.target.value === "" ? { clear_results: true } : { results: Number(e.target.value) });
    });
    $("#s-dl-log").addEventListener("click", () => S.project && download(`/api/searches/${S.project.id}/tracker.xlsx`));
    $("#s-dl-trail").addEventListener("click", () => S.project && download(`/api/searches/${S.project.id}/trail`));
    $("#s-history-close").addEventListener("click", closeHistory);
    $("#history-backdrop").addEventListener("click", closeHistory);
    $("#s-new").addEventListener("click", () => { S.project = null; S.analysis = null; store.set("search-project", ""); closeHistory(); go("s-brief"); });
    $("#s-history-clear").addEventListener("click", (e) => clearAll(e.currentTarget));
  }

  async function start() {
    // Read the address and set the mode before app.js finishes starting, so it leaves a search address alone.
    const hash = location.hash.slice(1);
    const mode = STEPS_S.includes(hash) ? "search" : hash.startsWith("step-") ? "screening" : (store.get("portal-mode") || "search");
    document.body.dataset.mode = mode;
    wire();
    await (window.appReady || Promise.resolve());
    const saved = store.get("search-project");
    if (saved) {
      try {
        adopt(await apiJson(`/api/searches/${saved}`));
      } catch {
        store.set("search-project", "");
      }
    }
    if (STEPS_S.includes(hash)) S.step = hash;
    else if (S.project) S.step = (S.project.attempts || []).length ? "s-log" : "s-build";
    setMode(mode, { remember: false });
    loadRecent();
  }

  async function refreshHistory() {
    await loadRecent();
    if (!$("#s-history-panel").hidden) renderHistory();
  }

  window.SearchUI = { go, open: openProject, openHistory, closeHistory, setMode, refreshHistory,
    project: () => S.project, analysis: () => S.analysis, step: () => S.step };
  start();
})();
