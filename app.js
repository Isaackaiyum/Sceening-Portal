/* Screening Portal front end. No build step: this file is what runs.
   All record text reaches the page through textContent, never innerHTML, so a
   title containing markup can only ever display as text. */
"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const compact = (n) => (n >= 100000 ? `${Math.round(n / 1000)}K` : fmt(n));
const pct = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "0%");

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

const state = {
  session: null,
  meta: null,
  dataset: null,
  requirements: null,
  analysis: null,
  suggested: { retain: "", noise: "" },
  yearBounds: null,
  lastRun: null,
  lastRunSignature: null,
  evidenceView: "noise",
  preview: { tab: "retained", page: 1, q: "", filter: "", sort: "relevance", decision: "", doctype: "", lang: "" },
  languages: { poll: null, data: null },
  history: { entries: [], currentId: "", poll: null },
};

/* The web version (the same app running inside the browser) sets PORTAL_WEB before this file loads. */
const WEB = Boolean(window.PORTAL_WEB);
const KEPT_IN_BROWSER = "Kept in this browser on this computer. Clearing this site's data in the browser deletes it, so back up now and then.";

/* API ------------------------------------------------------------------ */

async function api(path, { json, form, method } = {}) {
  const options = { method: method || (json || form ? "POST" : "GET") };
  if (json) {
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(json);
  } else if (form) {
    options.body = form;
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error(WEB
      ? "The portal stopped responding. Reload the page; your past runs are kept."
      : "The app's server is not responding. Check that its window is still open, then try again.");
  }
  if (!response.ok) {
    let detail = `The server returned an error (${response.status}).`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch { /* keep the generic message */ }
    throw new Error(detail);
  }
  return response;
}
const apiJson = async (path, options) => (await api(path, options)).json();

let toastTimer;
function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 7000);
}

/* Tag select ------------------------------------------------------------- */

const CROSS = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 10 10");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M1 1l8 8M9 1l-8 8");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  svg.append(path);
  return svg;
};

let tagSelectCount = 0;

class TagSelect {
  /* A searchable multi-select. Options are {name, count}. allowCustom accepts free text. */
  constructor(host, { placeholder, options = [], allowCustom = false, inputId, label, onChange }) {
    this.values = [];
    this.options = options;
    this.allowCustom = allowCustom;
    this.onChange = onChange || (() => {});
    this.active = -1;
    this.menuItems = [];
    const id = `tagmenu-${++tagSelectCount}`;
    this.list = h("div", { class: "tags-inline", style: "display:contents" });
    this.input = h("input", {
      type: "text", class: "taginput", placeholder, id: inputId || null,
      autocomplete: "off", spellcheck: false, role: "combobox",
    });
    this.input.setAttribute("aria-expanded", "false");
    this.input.setAttribute("aria-controls", id);
    this.input.setAttribute("aria-autocomplete", "list");
    if (label) this.input.setAttribute("aria-label", label);
    this.box = h("div", { class: "tagbox" }, this.list, this.input);
    this.menu = h("ul", { class: "tagmenu", id, role: "listbox", hidden: true });
    this.clearLink = h("button", { type: "button", class: "link", text: "Clear all", hidden: true, onclick: () => this.setValues([]) });
    this.root = h("div", { class: "tagselect" }, this.box, this.menu, h("div", { class: "tagselect-foot" }, this.clearLink));
    host.append(this.root);

    this.box.addEventListener("mousedown", (event) => {
      if (event.target === this.box) { event.preventDefault(); this.input.focus(); }
    });
    this.input.addEventListener("focus", () => this.open());
    this.input.addEventListener("input", () => this.open());
    this.input.addEventListener("blur", () => setTimeout(() => {
      this.close();
      // Half-typed text in a closed list could look like a selection when it is not one.
      if (!this.allowCustom) this.input.value = "";
    }, 120));
    this.input.addEventListener("keydown", (event) => this.onKey(event));
    this.input.addEventListener("paste", (event) => {
      if (!this.allowCustom) return;
      const text = (event.clipboardData || window.clipboardData).getData("text");
      if (/[,;\n]/.test(text)) {
        event.preventDefault();
        this.addMany(text.split(/[,;\n]/));
      }
    });
  }

  setOptions(options) { this.options = options; if (!this.menu.hidden) this.open(); }

  setValues(values) {
    this.values = Array.from(new Set(values));
    this.renderTags();
    this.onChange(this.values);
  }

  addMany(items) {
    const merged = this.values.slice();
    for (const raw of items) {
      const item = raw.trim();
      if (item && !merged.some((v) => v.toLowerCase() === item.toLowerCase())) merged.push(item);
    }
    this.setValues(merged);
  }

  add(value) {
    this.addMany([value]);
    this.input.value = "";
    this.open();
    this.box.scrollTop = this.box.scrollHeight;
  }

  remove(value) {
    this.setValues(this.values.filter((v) => v !== value));
    this.input.focus();
  }

  renderTags() {
    this.list.replaceChildren(
      ...this.values.map((value) =>
        h("span", { class: "tag", title: value },
          h("span", { class: "tag-text", text: value }),
          h("button", { type: "button", "aria-label": `Remove ${value}`, onclick: () => this.remove(value) }, CROSS()))
      )
    );
    this.clearLink.hidden = this.values.length < 3;
  }

  matches() {
    const needle = this.input.value.trim().toLowerCase();
    const chosen = new Set(this.values.map((v) => v.toLowerCase()));
    const found = [];
    for (const option of this.options) {
      if (chosen.has(option.name.toLowerCase())) continue;
      if (!needle || option.name.toLowerCase().includes(needle)) found.push(option);
      if (found.length >= 200) break;
    }
    if (needle) {
      // Names that start with what was typed come first.
      found.sort((a, b) => Number(!a.name.toLowerCase().startsWith(needle)) - Number(!b.name.toLowerCase().startsWith(needle)));
    }
    return found;
  }

  open() {
    const needle = this.input.value.trim();
    const found = this.matches();
    const items = found.map((option) => ({ value: option.name, count: option.count }));
    const exact = found.some((o) => o.name.toLowerCase() === needle.toLowerCase());
    // Offered last, so Enter takes the first real match when there is one.
    if (this.allowCustom && needle && !exact && !this.values.some((v) => v.toLowerCase() === needle.toLowerCase())) {
      items.push({ value: needle, add: true });
    }
    this.menuItems = items;
    this.active = items.length && needle ? 0 : -1;
    this.menu.replaceChildren(
      ...items.map((item, index) =>
        h("li", {
          role: "option", id: `${this.menu.id}-${index}`, class: item.add ? "tagmenu-add" : "",
          onmousedown: (event) => { event.preventDefault(); this.add(item.value); },
        },
        h("span", { text: item.add ? `Add "${item.value}"` : item.value }),
        item.count ? h("span", { class: "count", text: `${fmt(item.count)} records` }) : null)
      )
    );
    this.menu.hidden = items.length === 0;
    this.input.setAttribute("aria-expanded", String(!this.menu.hidden));
    this.highlight();
  }

  close() {
    this.menu.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }

  highlight() {
    $$("li", this.menu).forEach((li, index) => {
      li.setAttribute("aria-selected", String(index === this.active));
      if (index === this.active) {
        li.scrollIntoView({ block: "nearest" });
        this.input.setAttribute("aria-activedescendant", li.id);
      }
    });
  }

  onKey(event) {
    const size = this.menuItems.length;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (this.menu.hidden) this.open();
      else if (size) { this.active = (this.active + 1) % size; this.highlight(); }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (size) { this.active = (this.active - 1 + size) % size; this.highlight(); }
    } else if (event.key === "Enter" || (event.key === "," && this.allowCustom)) {
      const typed = this.input.value.trim();
      if (this.active >= 0 && this.menuItems[this.active]) {
        event.preventDefault();
        this.add(this.menuItems[this.active].value);
      } else if (typed && this.allowCustom) {
        event.preventDefault();
        this.add(typed);
      } else if (event.key === "Enter") {
        event.preventDefault();
      }
    } else if (event.key === "Backspace" && !this.input.value && this.values.length) {
      this.setValues(this.values.slice(0, -1));
    } else if (event.key === "Escape") {
      this.close();
    }
  }
}

const widgets = {};
const pickers = {};

/* Found in your data: every detected name as a clickable chip ----------------- */

class FoundPicker {
  constructor(host, { widget, singular, plural, getItems }) {
    this.host = host;
    this.widget = widget;
    this.singular = singular;
    this.plural = plural;
    this.getItems = getItems;
    this.expanded = false;
    this.items = [];
    this.limit = 40;

    this.count = h("span", { class: "found-count" });
    this.selected = h("span", { class: "found-selected", "aria-live": "polite" });
    this.filter = h("input", { type: "search", class: "found-filter", placeholder: `Filter ${plural}`, "aria-label": `Filter detected ${plural}` });
    this.filter.addEventListener("input", () => this.renderList());
    this.selectAll = h("button", { type: "button", class: "link", onclick: () => this.chooseShown() });
    this.clear = h("button", { type: "button", class: "link", text: "Clear selection", onclick: () => this.widget.setValues([]) });
    this.list = h("div", { class: "found-list", role: "group", "aria-label": `Detected ${plural}` });
    this.more = h("button", { type: "button", class: "link found-more", onclick: () => { this.expanded = !this.expanded; this.renderList(); } });
    host.replaceChildren(
      h("div", { class: "found-head" },
        h("span", { class: "found-title" }, "Found in your data ", this.count),
        this.selected),
      h("div", { class: "found-tools" }, this.filter, this.selectAll, this.clear),
      h("p", { class: "hint found-hint", text: "Click a name to exclude it, click again to keep it. Numbers are records that mention it." }),
      this.list,
      this.more,
    );
  }

  refresh() {
    this.items = (this.getItems() || []).filter((item) => item.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    this.host.hidden = !this.items.length;
    this.count.textContent = `(${fmt(this.items.length)})`;
    this.filter.hidden = this.items.length <= 12;
    this.renderList();
  }

  shown() {
    const needle = this.filter.value.trim().toLowerCase();
    return needle ? this.items.filter((item) => item.name.toLowerCase().includes(needle)) : this.items;
  }

  renderList() {
    const shown = this.shown();
    const filtering = Boolean(this.filter.value.trim());
    const visible = this.expanded || filtering ? shown : shown.slice(0, this.limit);
    const chosen = new Set(this.widget.values.map((v) => v.toLowerCase()));
    this.list.replaceChildren(...visible.map((item) => {
      const on = chosen.has(item.name.toLowerCase());
      return h("button", {
        type: "button", class: "found-chip", "aria-pressed": String(on), title: `${item.name}: ${fmt(item.count)} records`,
        onclick: () => this.toggle(item.name),
      }, h("span", { class: "found-name", text: item.name }), h("span", { class: "found-n", text: compact(item.count) }));
    }));
    if (filtering && !shown.length) this.list.append(h("span", { class: "hint", text: `No detected ${this.plural} match.` }));
    this.more.hidden = filtering || shown.length <= this.limit;
    this.more.textContent = this.expanded ? "Show fewer" : `Show all ${fmt(shown.length)}`;
    this.selectAll.textContent = filtering ? `Select all ${fmt(shown.length)} shown` : `Select all ${fmt(shown.length)}`;
    this.selectAll.disabled = !shown.length;
    this.sync();
  }

  sync() {
    const chosen = new Set(this.widget.values.map((v) => v.toLowerCase()));
    for (const chip of $$(".found-chip", this.list)) {
      chip.setAttribute("aria-pressed", String(chosen.has($(".found-name", chip).textContent.toLowerCase())));
    }
    const n = this.widget.values.length;
    this.selected.textContent = n ? `${fmt(n)} ${n === 1 ? this.singular : this.plural} selected` : "None selected";
    this.clear.hidden = !n;
  }

  toggle(name) {
    const lower = name.toLowerCase();
    const values = this.widget.values;
    if (values.some((v) => v.toLowerCase() === lower)) this.widget.setValues(values.filter((v) => v.toLowerCase() !== lower));
    else this.widget.addMany([name]);
  }

  chooseShown() {
    this.widget.addMany(this.shown().map((item) => item.name));
  }
}

/* Rule text helpers: the same syntax as portal/rules.py ------------------ */

function parseRuleLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const colon = trimmed.indexOf(":");
  const name = colon >= 0 ? trimmed.slice(0, colon).trim() : "";
  const body = colon >= 0 ? trimmed.slice(colon + 1) : trimmed;
  const terms = [];
  for (const match of body.matchAll(/\s*"([^"]*)"\s*|([^,;]+)/g)) {
    const term = (match[1] !== undefined ? match[1] : match[2]).trim();
    if (term) terms.push(term);
  }
  return { name, terms };
}

const formatTerm = (term) => (/[,;]/.test(term) ? `"${term}"` : term);
const formatRule = (name, terms) => `${name}: ${terms.map(formatTerm).join(", ")}`;

function countRules(text) {
  return text.split("\n").filter((line) => {
    const parsed = parseRuleLine(line);
    return parsed && parsed.terms.length;
  }).length;
}

/* Rule editors ------------------------------------------------------------ */

class RuleEditor {
  constructor(kind) {
    this.kind = kind;
    this.root = $(`.editor[data-kind="${kind}"]`);
    this.textarea = $("textarea", this.root);
    this.paint = $(".paint", this.root);
    this.gutter = $(".gutter-inner", this.root);
    this.issues = $(`#${kind}-issues`);
    this.reset = $(`#${kind}-reset`);
    this.counts = new Map();
    this.textarea.addEventListener("input", () => { this.render(); onRulesEdited(); });
    this.textarea.addEventListener("scroll", () => this.syncScroll());
    new ResizeObserver(() => this.render()).observe(this.root);
    this.reset.addEventListener("click", () => {
      this.set(state.suggested[kind]);
      onRulesEdited();
      this.textarea.focus();
    });
  }

  get value() { return this.textarea.value; }

  set(text) {
    this.textarea.value = text;
    this.textarea.scrollTop = 0;
    this.render();
  }

  syncScroll() {
    this.paint.scrollTop = this.textarea.scrollTop;
    this.paint.scrollLeft = this.textarea.scrollLeft;
    this.gutter.style.transform = `translateY(${-this.textarea.scrollTop}px)`;
  }

  render() {
    const lines = this.value.split("\n");
    const rows = lines.map((line) => {
      const row = h("div", { class: "pl" });
      if (line.trim().startsWith("#")) {
        row.append(h("span", { class: "r-comment", text: line }));
      } else {
        const colon = line.indexOf(":");
        if (colon < 0) {
          row.append(line);
        } else {
          row.append(
            h("span", { class: "r-name", text: line.slice(0, colon) }),
            h("span", { class: "r-punct", text: ":" }),
            line.slice(colon + 1)
          );
        }
      }
      return row;
    });
    // The painted text must wrap at the same width as the textarea, whose scrollbar takes space.
    this.paint.style.right = `${this.textarea.offsetWidth - this.textarea.clientWidth}px`;
    this.paint.replaceChildren(...rows);
    this.rows = rows;
    this.renderGutter();
    this.syncScroll();
    this.reset.hidden = !state.suggested[this.kind] || this.value === state.suggested[this.kind];
  }

  renderGutter() {
    const rows = this.rows || [];
    this.gutter.replaceChildren(
      ...rows.map((row, index) => {
        const info = this.counts.get(index);
        // A wrapped rule is taller than one line, so its count row must match its height.
        const style = `height:${row.offsetHeight}px`;
        if (!info) return h("div", { class: "gutter-line", style, text: "\u00a0" });
        if (info.issue) return h("div", { class: "gutter-line is-issue", style, text: "!" });
        return h("div", { class: `gutter-line${info.count === 0 ? " is-zero" : ""}`, style, text: compact(info.count) });
      })
    );
  }

  applyImpact(lines) {
    this.counts = new Map(lines.map((item) => [item.line, item]));
    this.renderGutter();
    const problems = lines.filter((item) => item.issue).map((item) => `Line ${item.line + 1}: ${item.issue}`);
    this.issues.textContent = problems.slice(0, 2).join(" ");
  }
}

const editors = {};
let impactTimer = null;
let impactRequest = 0;

async function refreshImpact() {
  if (!state.dataset) {
    editors.retain.applyImpact([]);
    editors.noise.applyImpact([]);
    return;
  }
  const ticket = ++impactRequest;
  try {
    const data = await apiJson("/api/rule-impact", {
      json: {
        session: state.session,
        retain_rules: editors.retain.value,
        noise_rules: editors.noise.value,
        noise_in_abstract: $("#noise-in-abstract").checked,
      },
    });
    if (ticket !== impactRequest) return;
    editors.retain.applyImpact(data.retain);
    editors.noise.applyImpact(data.noise);
    renderTopicSources(data);
    const notes = [];
    if (data.conflicts.length && dropFromLeaveOut(data.conflicts)) return;  // a word on the keep list is kept
    const broad = (data.noise || []).filter((l) => l.on_topic >= 5 && l.on_topic >= 0.2 * l.count)
      .sort((a, b) => b.on_topic - a.on_topic);
    let note = $("#noise-broad");
    if (!note) {
      note = h("p", { class: "broad-note", id: "noise-broad", hidden: true });
      editors.noise.issues.after(note);
    }
    note.hidden = !broad.length;
    if (broad.length) {
      const label = (l) => l.name.replace(/_/g, " ").replace(/ Tags$/, "");
      const named = broad.slice(0, 2).map((l) => `${label(l)} (${fmt(l.on_topic)} papers)`).join(" and ");
      note.textContent = `Worth a look before you run: ${named} ${broad.length === 1 ? "leaves" : "leave"} out papers whose titles `
        + "are on your topic, because one of its words is in their abstract. Open the topic's card below to see them; "
        + "a word that is too general can come off the line.";
    }
    if (notes.length) editors.noise.issues.textContent = notes.join(" ");
  } catch { /* the gutter is a convenience, and the audit reports real errors */ }
}

/* A word can't be on both lists: when the keep list has it, it comes off the leave-out list (the keep list is the
   person's own statement of the topic). */
function dropFromLeaveOut(words) {
  const key = (term) => term.toLowerCase().replace(/[’‘]/g, "'").replace(/[\s\-_]+/g, " ").trim();
  const gone = new Set(words.map(key));
  const removed = [];
  const lines = editors.noise.value.split("\n").flatMap((line) => {
    const at = line.indexOf(":");
    if (at < 0 || line.trim().startsWith("#")) return [line];
    const terms = line.slice(at + 1).split(",").map((t) => t.trim()).filter(Boolean);
    const kept = terms.filter((t) => { const drop = gone.has(key(t)); if (drop) removed.push(t); return !drop; });
    if (kept.length === terms.length) return [line];
    return kept.length ? [`${line.slice(0, at)}: ${kept.join(", ")}`] : [];
  });
  if (!removed.length) return false;
  editors.noise.set(lines.join("\n"));
  noteActivity("Topics", "Took words off the leave-out list because they are on the keep list", removed.join(", "));
  toast(`${removed.slice(0, 3).map((t) => `“${t}”`).join(", ")} ${removed.length === 1 ? "is" : "are"} on your keep list, so ${removed.length === 1 ? "it was" : "they were"} taken off the leave-out list.`);
  onRulesEdited();
  return true;
}

const SOURCE_LABELS = { brief: "From your brief", records: "From your records", ticked: "Ticked by you", you: "Added by you" };

/* The Topics step is long: a row of buttons at its top jumps to each part, and shows only the parts on screen. */
function updateRulesJump() {
  const nav = $("#rules-jump");
  let shown = 0;
  for (const button of $$("button[data-jump]", nav)) {
    const target = document.getElementById(button.dataset.jump);
    button.hidden = !target || target.hidden;
    if (!button.hidden) shown += 1;
  }
  nav.hidden = shown < 3;
}

function wireRulesJump() {
  $$("#rules-jump button[data-jump]").forEach((button) => button.addEventListener("click", () => {
    const target = document.getElementById(button.dataset.jump);
    if (!target) return;
    if (target.tagName === "DETAILS") target.open = true;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
}

function renderTopicSources(data) {
  // Why each word is on the lists, and the papers behind each topic and word. Each topic is a card with a coloured
  // edge (green to keep, red to leave out); explanations and papers open from buttons on the right.
  const panel = $("#topic-sources");
  setTimeout(updateRulesJump, 0);
  const sources = data.sources || { retain: [], noise: [] };
  const counts = { retain: new Map((data.retain || []).map((l) => [l.line, l.count])), noise: new Map((data.noise || []).map((l) => [l.line, l.count])) };
  const onTopic = new Map((data.noise || []).map((l) => [l.line, l.on_topic || 0]));
  const any = sources.retain.length || sources.noise.length;
  panel.hidden = !any;
  if (!any) return;
  for (const kind of ["retain", "noise"]) {
    const box = $(kind === "retain" ? "#sources-retain" : "#sources-noise");
    const lines = sources[kind];
    $(kind === "retain" ? "#sources-retain-n" : "#sources-noise-n").textContent = lines.length ? `${lines.length} topic${lines.length === 1 ? "" : "s"}` : "";
    if (!lines.length) {
      box.replaceChildren(h("p", { class: "hint", text: "Nothing on this list yet." }));
      continue;
    }
    box.replaceChildren(...lines.map((line) => {
      const count = counts[kind].get(line.line);
      const linePapers = h("div", { class: "src-papers", hidden: true });
      const papersButton = h("button", { type: "button", class: "src-btn", "aria-expanded": "false" },
        h("span", { text: "Papers" }), h("span", { class: "chev", "aria-hidden": "true" }));
      papersButton.addEventListener("click", () => togglePaperList(papersButton, linePapers, line.terms.map((t) => t.term), kind));
      const rows = [];
      for (const term of line.terms) {
        const detail = h("tr", { class: "src-detail", hidden: true }, h("td", { colSpan: 5 }));
        const button = h("button", { type: "button", class: "src-btn src-btn--small", "aria-expanded": "false" },
          h("span", { text: "Why and papers" }), h("span", { class: "chev", "aria-hidden": "true" }));
        button.addEventListener("click", () => toggleTermDetail(button, detail, term, kind));
        const risky = kind === "noise" && term.also_keep && term.count && term.also_keep >= term.count * 0.5;
        rows.push(
          h("tr", {},
            h("td", { class: "src-term" }, term.term),
            h("td", {}, h("span", { class: `src src--${term.kind}`, text: SOURCE_LABELS[term.kind] || term.kind })),
            h("td", { class: "num", text: term.count === undefined ? "" : fmt(term.count) }),
            kind === "noise"
              ? h("td", { class: `num${risky ? " warn-count" : ""}`, text: term.also_keep ? fmt(term.also_keep) : "0" })
              : h("td", { class: "num src-blank" }),
            h("td", { class: "src-action" }, button)),
          detail);
      }
      const countText = count === undefined ? "" : `${kind === "noise" ? "Leaves out" : "Matches"} ${fmt(count)} ${count === 1 ? "paper" : "papers"}`;
      // Each card folds to its header; the words and where they came from open with a click, and stay open while
      // the lists are edited.
      const key = `${kind}:${line.name}`;
      const open = state.openTopics.has(key);
      const body = h("div", { class: "src-topic-body", hidden: !open },
        h("table", { class: "src-terms" },
          h("thead", {}, h("tr", {},
            h("th", { text: "Word" }), h("th", { text: "Where it came from" }), h("th", { class: "num", text: "Papers" }),
            h("th", { class: "num", text: kind === "noise" ? "Also on keep list" : "" }), h("th", {}))),
          h("tbody", {}, ...rows)));
      const toggle = h("button", { type: "button", class: "src-topic-toggle", "aria-expanded": String(open),
        title: open ? "Hide the words" : "Show the words and where they came from" },
        h("span", { class: "src-caret", "aria-hidden": "true" }),
        h("span", { class: "src-topic-name", text: line.name.replace(/_/g, " ") }),
        h("span", { class: "src-pill", text: `${line.terms.length} word${line.terms.length === 1 ? "" : "s"}` }),
        countText ? h("span", { class: `src-pill src-pill--${kind}`, text: countText }) : null,
        kind === "noise" && onTopic.get(line.line) ? h("span", {
          class: "src-pill src-pill--check",
          title: "Papers whose titles are on two or more of your keep topics, left out only because a word on this line is in their abstract or keywords",
          text: `${fmt(onTopic.get(line.line))} look on-topic`,
        }) : null);
      toggle.addEventListener("click", () => {
        const now = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(now));
        toggle.title = now ? "Hide the words" : "Show the words and where they came from";
        body.hidden = !now;
        if (now) state.openTopics.add(key); else state.openTopics.delete(key);
      });
      return h("article", { class: `src-topic src-topic--${kind}` },
        h("header", { class: "src-topic-head" }, toggle, papersButton),
        linePapers,
        body);
    }));
  }
}

async function togglePaperList(button, holder, terms, side) {
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  holder.hidden = !open;
  if (!open) return;
  holder.replaceChildren(h("p", { class: "hint", text: "Loading the papers…" }));
  holder.replaceChildren(await topicPaperList(terms, side));
}

async function toggleTermDetail(button, row, term, side) {
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  row.hidden = !open;
  if (!open) return;
  const cell = row.firstChild;
  cell.replaceChildren(...[
    term.text ? h("p", { class: "src-why", text: term.text }) : null,
    term.quote ? h("q", { class: "src-quote", text: term.quote }) : null,
    h("p", { class: "hint", text: "Loading the papers…" })].filter(Boolean));
  const list = await topicPaperList([term.term], side);
  cell.lastChild.replaceWith(list);
}

const PAPER_PAGE = 60;
const MARK_TEXT = { keep: "Keep", maybe: "Maybe", reject: "Reject", clear: "Clear" };

async function topicPaperList(terms, side) {
  // The papers behind a topic or word, each with a tick box. "Select all" covers every matching paper, including
  // ones not shown yet, and the buttons mark the ticked papers Keep, Maybe or Reject (the same marks as step 4).
  const ask = (words, offset, limit) => apiJson("/api/topic-papers", { json: {
    session: state.session, terms: words, side, retain_rules: editors.retain.value, noise_rules: editors.noise.value,
    noise_in_abstract: $("#noise-in-abstract").checked, limit, offset,
  } });
  const fetchPage = (offset) => ask(terms, offset, PAPER_PAGE);
  let data;
  try {
    data = await fetchPage(0);
  } catch (error) {
    return h("p", { class: "error", text: error.message });
  }
  if (!data.total) return h("p", { class: "hint", text: "No papers in your records match this." });

  const all = data.indexes;
  const marks = new Map(Object.entries(data.decisions || {}).map(([index, value]) => [Number(index), value]));
  const selected = new Set();
  const boxes = new Map();
  const badges = new Map();
  let shown = 0;

  const note = h("p", { class: "hint paper-note" });
  const allBox = h("input", { type: "checkbox", class: "paper-all-box" });
  const picked = h("span", { class: "paper-picked" });
  const buttons = ["keep", "maybe", "reject", "clear"].map((value) => h("button", {
    type: "button", class: `dec dec--${value}`, text: MARK_TEXT[value], disabled: true,
    title: value === "clear" ? "Remove the mark from the ticked papers" : `Mark the ticked papers ${MARK_TEXT[value]}`,
    onclick: () => mark(value),
  }));
  const list = h("ol", { class: "paper-list paper-list--pick" });
  const more = h("button", { type: "button", class: "btn btn--ghost paper-more", onclick: showMore });

  function describe() {
    const counts = { keep: 0, maybe: 0, reject: 0 };
    for (const value of marks.values()) counts[value] = (counts[value] || 0) + 1;
    const marked = Object.entries(counts).filter(([, n]) => n).map(([value, n]) => `${fmt(n)} ${MARK_TEXT[value]}`);
    const lead = side === "noise" && data.also_keep
      ? `${fmt(data.also_keep)} of the ${fmt(data.total)} papers also match the keep list. They come first: they are the papers you would lose by leaving this out.`
      : `${fmt(data.total)} ${data.total === 1 ? "paper" : "papers"}${data.total > shown ? `, the first ${fmt(shown)} shown` : ""}.`;
    note.textContent = marked.length ? `${lead} Already marked: ${marked.join(", ")}.` : lead;
  }

  function sync() {
    const n = selected.size;
    picked.textContent = n ? `${fmt(n)} ticked` : "Tick papers, or select all";
    allBox.checked = n > 0 && n === all.length;
    allBox.indeterminate = n > 0 && n < all.length;
    for (const button of buttons) button.disabled = n === 0;
    for (const [index, box] of boxes) box.checked = selected.has(index);
  }

  function setBadge(index) {
    const badge = badges.get(index);
    if (!badge) return;
    const value = marks.get(index) || "";
    badge.hidden = !value;
    badge.className = `paper-mark paper-mark--${value}`;
    badge.textContent = MARK_TEXT[value] || "";
  }

  function item(paper, number) {
    const box = h("input", { type: "checkbox", class: "paper-box-tick", "aria-label": `Tick ${paper.title || "this paper"}` });
    box.checked = selected.has(paper.index);
    box.addEventListener("change", () => {
      if (box.checked) selected.add(paper.index); else selected.delete(paper.index);
      sync();
    });
    boxes.set(paper.index, box);
    const badge = h("span", { class: "paper-mark", hidden: true });
    badges.set(paper.index, badge);
    if (paper.decision) marks.set(paper.index, paper.decision);
    setBadge(paper.index);
    // The number is drawn here rather than by the list itself: Safari lines a list number up with the first line of
    // text, which put it on top of the tick box.
    const marksOf = paper.marks || {};
    const keepWords = paper.keep_words || [];
    const dropWords = paper.drop_words || [];
    // One quiet line under the title: the year, your mark, and the keep and leave-out words the paper has (a few,
    // with the rest counted), each after a small coloured dot.
    const few = (words) => (words.length > 4 ? `${words.slice(0, 4).join(", ")} +${words.length - 4}` : words.join(", "));
    const meta = h("span", { class: "pl-meta" },
      paper.year ? h("span", { class: "pl-year", text: paper.year }) : null,
      badge,
      keepWords.length
        ? h("span", { class: "pl-words", title: `Keep-list words: ${keepWords.join(", ")}` }, h("span", { class: "pl-dot pl-dot--keep", "aria-hidden": "true" }), `Keep: ${few(keepWords)}`)
        : paper.also_keep ? h("span", { class: "pl-words" }, h("span", { class: "pl-dot pl-dot--keep", "aria-hidden": "true" }), "Also on keep list") : null,
      dropWords.length
        ? h("span", { class: "pl-words", title: `Leave-out words: ${dropWords.join(", ")}` }, h("span", { class: "pl-dot pl-dot--drop", "aria-hidden": "true" }), `Leave out: ${few(dropWords)}`)
        : null,
      !keepWords.length && !dropWords.length && paper.words.length ? h("span", { class: "pl-words", text: paper.words.join(", ") }) : null);
    return h("li", {},
      h("div", { class: "paper-row" },
        box,
        h("span", { class: "paper-num", "aria-hidden": "true", text: `${number}.` }),
        h("details", {},
          h("summary", {}, h("span", { class: "paper-title" }, ...markedText(paper.title || "(no title)", marksOf.title, "pl")), meta),
          h("p", { class: "paper-abstract" }, ...(paper.abstract ? markedText(paper.abstract, marksOf.abstract, "pl") : ["No abstract in the file."])))));
  }

  async function tickWord(word, on) {
    // Tick (or untick) every paper in this list that has one word, including the ones not shown yet.
    try {
      const found = await ask([word], 0, 1);
      const inList = new Set(all);
      for (const index of found.indexes) {
        if (!inList.has(index)) continue;
        if (on) selected.add(index); else selected.delete(index);
      }
      sync();
      return found.indexes.filter((index) => inList.has(index)).length;
    } catch (error) {
      toast(error.message);
      return 0;
    }
  }

  function add(papers) {
    list.append(...papers.map((paper, i) => item(paper, shown + i + 1)));
    shown += papers.length;
    const left = data.total - shown;
    more.hidden = left <= 0;
    more.textContent = `Show ${fmt(Math.min(PAPER_PAGE, left))} more`;
    describe();
  }

  async function showMore() {
    more.disabled = true;
    try {
      const page = await fetchPage(shown);
      add(page.papers);
      sync();
    } catch (error) {
      toast(error.message);
    } finally {
      more.disabled = false;
    }
  }

  async function mark(value) {
    const rows = [...selected];
    if (!rows.length) return;
    for (const button of buttons) button.disabled = true;
    try {
      await apiJson("/api/decision", { json: { session: state.session, rows, decision: value } });
    } catch (error) {
      toast(error.message);
      sync();
      return;
    }
    for (const index of rows) {
      if (value === "clear") marks.delete(index); else marks.set(index, value);
      setBadge(index);
    }
    selected.clear();
    sync();
    describe();
    const count = `${fmt(rows.length)} ${rows.length === 1 ? "paper" : "papers"}`;
    toast(value === "clear" ? `Cleared the mark on ${count}.` : `Marked ${count} ${MARK_TEXT[value]}.`);
    if (state.lastRun) {
      loadPrisma();
      loadRecords();
    }
  }

  allBox.addEventListener("change", () => {
    if (allBox.checked) all.forEach((index) => selected.add(index)); else selected.clear();
    sync();
  });

  add(data.papers);
  sync();
  const box = h("div", { class: "paper-box paper-box--pick" },
    note,
    h("div", { class: "paper-tools" },
      h("label", { class: "paper-all" }, allBox, h("span", { text: `Select all ${fmt(data.total)}` })),
      picked,
      h("span", { class: "paper-actions" }, h("span", { class: "paper-actions-label", text: "Mark ticked:" }), ...buttons)),
    list,
    more,
    h("p", { class: "hint paper-foot", text: "Reject takes a paper out of the AI files and the clean Excel, the same as Reject in step 4. Keep and Maybe show up there too." }));
  box.tickWord = tickWord;
  return box;
}

function markedText(text, spans, style = "") {
  // Text with the keep words and the leave-out words marked. In the step 3 paper lists ("pl") keep words get a soft
  // underline and leave-out words a light tint, so a long list stays easy to read.
  if (!spans || !spans.length) return [text];
  const out = [];
  let at = 0;
  for (const [start, end, kind] of spans) {
    if (start < at || end > text.length) continue;
    if (start > at) out.push(text.slice(at, start));
    const cls = style === "pl" ? (kind === "drop" ? "pl-drop" : "pl-keep") : kind === "drop" ? "noise" : "retain";
    out.push(h("mark", { class: cls, text: text.slice(start, end) }));
    at = end;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function onRulesEdited() {
  clearTimeout(impactTimer);
  impactTimer = setTimeout(refreshImpact, 300);
  syncEvidenceChecks();
  updateActionBar();
}

/* Uploads ----------------------------------------------------------------- */

function setDrop(cardId, { name, meta, busy, files, onRemove }) {
  const card = $(cardId);
  const drop = $(".drop", card);
  drop.classList.toggle("is-busy", Boolean(busy));
  drop.classList.toggle("is-loaded", Boolean(name));
  $(".drop-empty", drop).hidden = Boolean(name);
  const done = $(".drop-done", drop);
  done.hidden = !name;
  if (!name) return;
  // One line per file, each with × to take it out again (a wrong file added by mistake).
  const rows = files && files.length ? files : [{ name, meta }];
  done.replaceChildren(...[
    ...rows.map((file, index) => h("span", { class: "drop-file" },
      h("span", { class: "drop-file-text" },
        h("span", { class: "drop-name", text: file.name }),
        h("span", { class: "drop-meta", text: file.meta || "" })),
      onRemove ? h("button", {
        type: "button", class: "drop-remove", title: "Remove this file", "aria-label": `Remove ${file.name}`, text: "×",
        onclick: (event) => { event.preventDefault(); event.stopPropagation(); onRemove(index, file.name); },
      }) : null)),
    rows.length > 1 ? h("span", { class: "drop-meta drop-total", text: `Together: ${meta}` }) : null,
  ].filter(Boolean));
}

function showRequirementsCard() {
  const r = state.requirements;
  if (!r) { setDrop("#drop-req", {}); $("#add-req").hidden = true; return; }
  setDrop("#drop-req", {
    name: r.filename, meta: requirementsMeta(), onRemove: removeRequirements,
    files: (r.files || []).map((f) => ({ name: f.name, meta: `${fmt(f.words)} words` })),
  });
  $("#add-req").hidden = false;
}

function showDatasetCard() {
  const d = state.dataset;
  if (!d) { setDrop("#drop-data", {}); $("#add-data").hidden = true; return; }
  setDrop("#drop-data", {
    name: d.filename, meta: datasetMeta(), onRemove: removeDataset,
    files: (d.files || []).length > 1 ? d.files.map((f) => ({ name: f.name, meta: `${fmt(f.records)} records` })) : null,
  });
  $("#add-data").hidden = false;
}

async function removeRequirements(index, name) {
  try {
    const data = await apiJson("/api/remove/requirements", { json: { session: state.session, index } });
    if (data.requirements) applyRequirements(data.requirements);
    else {
      state.requirements = null;
      state.analysis = null;
      showRequirementsCard();
      renderHints({});
    }
    showError("#err-req", "");
    toast(`Removed ${name}.`);
    await analyze();
  } catch (error) {
    toast(error.message);
  }
}

async function removeDataset(index, name) {
  try {
    const data = await apiJson("/api/remove/dataset", { json: { session: state.session, index } });
    if (data.dataset) applyDataset(data.dataset);
    else {
      state.dataset = null;
      showDatasetCard();
      renderMapping();
      renderYearControls(true);
      $("#year-hist").replaceChildren();
      markResultsStale();
      updateActionBar();
    }
    showError("#err-data", "");
    toast(data.cleared_decisions ? `Removed ${name}. Your Keep, Maybe and Reject marks were cleared, because the records moved.` : `Removed ${name}.`);
    await analyze();
  } catch (error) {
    toast(error.message);
  }
}

function showError(id, message) {
  const node = $(id);
  node.textContent = message || "";
  node.hidden = !message;
}

async function uploadFiles(kind, files, append = false) {
  const isReq = kind === "requirements";
  const card = isReq ? "#drop-req" : "#drop-data";
  const errorId = isReq ? "#err-req" : "#err-data";
  showError(errorId, "");
  const existing = isReq ? state.requirements : state.dataset;
  const label = files.map((f) => f.name).join(", ");
  setDrop(card, { name: existing && append ? `${existing.filename} + ${label}` : label, meta: "Reading...", busy: true });
  const form = new FormData();
  form.append("session", state.session);
  form.append("append", String(append));
  for (const file of files) form.append("files", file);
  try {
    const data = await apiJson(`/api/upload/${kind}`, { form });
    if (isReq) applyRequirements(data); else applyDataset(data);
    await analyze();
  } catch (error) {
    showError(errorId, error.message);
    if (isReq) showRequirementsCard();
    else showDatasetCard();
  }
}

function requirementsMeta() {
  const r = state.requirements;
  const count = (r.files || []).length;
  return count > 1 ? `${fmt(r.words)} words across ${count} files` : `${fmt(r.words)} words`;
}

function datasetMeta() {
  const d = state.dataset;
  const years = d.year_counts.length ? `, ${d.year_counts[0][0]} to ${d.year_counts[d.year_counts.length - 1][0]}` : "";
  const sheet = d.sheet ? `, sheet "${d.sheet}"` : "";
  const files = d.filename.includes(" + ") ? `, ${d.filename.split(" + ").length} files` : "";
  return `${fmt(d.records)} records${years}${sheet}${files}`;
}

function applyRequirements(data) {
  state.requirements = data;
  showRequirementsCard();
  // The brief's years (and anything else it rules out) are suggested straight away, before its topics are read.
  if (data.hints) renderHints(data.hints);
}

function applyDataset(data) {
  state.dataset = data;
  showDatasetCard();
  const notes = $("#dataset-notes");
  notes.textContent = (data.notes || []).join(" ");
  notes.hidden = !(data.notes || []).length;
  renderMapping();
  renderYearControls(true);
  renderEntityOptions();
  renderDuplicates();
  renderLanguageFilter();
  $("#affil-row").hidden = !(data.mapping.affiliation || []).length;
  markResultsStale();
  updateActionBar();
}

function wireDropCard(cardId, inputId, kind) {
  const card = $(cardId);
  const input = $(inputId);
  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    input.value = "";
    if (files.length) uploadFiles(kind, files);
  });
  ["dragenter", "dragover"].forEach((type) => card.addEventListener(type, (event) => {
    event.preventDefault();
    card.classList.add("is-over");
  }));
  ["dragleave", "drop"].forEach((type) => card.addEventListener(type, (event) => {
    event.preventDefault();
    if (type === "drop" || !card.contains(event.relatedTarget)) card.classList.remove("is-over");
  }));
  card.addEventListener("drop", (event) => {
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) uploadFiles(kind, files);
  });
}

/* Column mapping ---------------------------------------------------------- */

const FIELD_LABELS = {
  title: "Title",
  abstract: "Abstract",
  keywords: "Subjects or keywords",
  year: "Year",
  doc_type: "Document type",
  affiliation: "Author affiliations",
  geography: "Country or location",
  source: "Journal or source",
  authors: "Authors",
  doi: "DOI",
  citations: "Citation count",
};
const MULTI_FIELDS = new Set(["keywords", "affiliation", "geography"]);

function renderMapping() {
  const d = state.dataset;
  const card = $("#mapping-card");
  card.hidden = !d;
  if (!d) return;
  const found = Object.values(d.mapping).filter((v) => v.length).length;
  const missing = ["title", "keywords", "year"].filter((f) => !(d.mapping[f] || []).length).map((f) => FIELD_LABELS[f].toLowerCase());
  $("#mapping-summary").textContent = missing.length ? `No column found for: ${missing.join(", ")}` : `${found} of ${Object.keys(FIELD_LABELS).length} found`;
  if (missing.length) card.open = true;
  const host = $("#mapping");
  host.replaceChildren();
  for (const [field, label] of Object.entries(FIELD_LABELS)) {
    const chosen = d.mapping[field] || [];
    if (MULTI_FIELDS.has(field)) {
      const wrapper = h("div", { class: "field" }, h("span", { text: label }));
      const inner = h("div");
      wrapper.append(inner);
      const select = new TagSelect(inner, {
        placeholder: chosen.length ? "Add a column" : "Choose columns",
        label,
        options: d.columns.map((name) => ({ name })),
      });
      select.values = chosen.slice();
      select.renderTags();
      select.onChange = (values) => sendMapping(field, values);
      host.append(wrapper);
    } else {
      const select = h("select", { "aria-label": label },
        h("option", { value: "", text: "None" }),
        d.columns.map((name) => h("option", { value: name, text: name, selected: chosen[0] === name })));
      const sample = h("span", { class: "sample", text: chosen[0] ? `Example: ${d.samples[chosen[0]] || "(empty)"}` : "Not used" });
      select.addEventListener("change", () => sendMapping(field, select.value ? [select.value] : []));
      host.append(h("label", { class: "field" }, h("span", { text: label }), select, sample));
    }
  }
}

let mappingBusy = false;
async function sendMapping(field, values) {
  if (mappingBusy) return;
  mappingBusy = true;
  try {
    const mapping = { ...state.dataset.mapping, [field]: values };
    const data = await apiJson("/api/mapping", { json: { session: state.session, mapping } });
    const open = $("#mapping-card").open;
    applyDataset(data);
    $("#mapping-card").open = open;
    await analyze();
  } catch (error) {
    toast(error.message);
  } finally {
    mappingBusy = false;
  }
}

/* Year range --------------------------------------------------------------- */

function currentYears() {
  const read = (id) => {
    const value = $(id).value.trim();
    return value === "" ? null : Number.parseInt(value, 10);
  };
  return { start: read("#year-start"), end: read("#year-end") };
}

function renderYearControls(reset) {
  const d = state.dataset;
  const note = $("#year-note");
  const hasYears = d && d.year_counts.length;
  if (!d) { note.textContent = "Upload a dataset to see its years."; return; }
  if (!hasYears) {
    state.yearBounds = null;
    note.textContent = "No readable years in this dataset, so the year filter will not remove anything. Check the year column under Columns used.";
    $("#year-hist").replaceChildren();
    return;
  }
  const first = d.year_counts[0][0];
  const last = d.year_counts[d.year_counts.length - 1][0];
  state.yearBounds = { first, last };
  if (reset) {
    $("#year-start").value = first;
    $("#year-end").value = last;
  }
  note.textContent = d.missing_years
    ? `${fmt(d.missing_years)} records have no readable year. They are kept and marked, because the year check cannot apply to them.`
    : "";
  drawYears();
}

function drawYears() {
  const d = state.dataset;
  const host = $("#year-hist");
  if (!d || !d.year_counts.length) { host.replaceChildren(); return; }
  const { first, last } = state.yearBounds;
  const { start, end } = currentYears();
  const counts = new Map(d.year_counts.map(([y, c]) => [y, c]));
  const span = Math.max(1, last - first + 1);
  const peak = Math.max(...counts.values());
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${span * 10} 58`);
  svg.setAttribute("preserveAspectRatio", "none");
  for (let year = first; year <= last; year += 1) {
    const value = counts.get(year) || 0;
    if (!value) continue;
    const height = Math.max(2, (value / peak) * 56);
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", (year - first) * 10 + 1);
    rect.setAttribute("y", 58 - height);
    rect.setAttribute("width", 8);
    rect.setAttribute("height", height);
    const inside = (start === null || year >= start) && (end === null || year <= end);
    rect.setAttribute("class", `bar${inside ? " in" : ""}`);
    svg.append(rect);
  }
  host.replaceChildren(svg);
  const atFull = start === first && end === last;
  $("#year-reset").hidden = atFull;
}

/* Entity pick lists -------------------------------------------------------- */

function renderEntityOptions() {
  const entities = (state.dataset && state.dataset.entities) || { nations: {}, places: [], universities: [] };
  const nationCounts = entities.nations || {};
  const nations = state.meta.countries.map((name) => ({ name, count: nationCounts[name] || 0 }));
  // Nations in the dataset come first, most frequent at the top.
  nations.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  widgets.nations.setOptions(nations);

  const detected = new Map((entities.places || []).map((p) => [p.name, p.count]));
  const places = [
    ...(entities.places || []),
    ...state.meta.places.filter((name) => !detected.has(name)).map((name) => ({ name })),
  ];
  widgets.places.setOptions(places);
  widgets.universities.setOptions(entities.universities || []);
  const uniCount = (entities.universities || []).length;
  for (const picker of Object.values(pickers)) picker.refresh();
  $("#uni-note").textContent = uniCount
    ? `${fmt(uniCount)} universities were detected in this dataset. Pick from them or type your own.`
    : "Type the names to exclude. Spellings such as Univ. of Lagos are matched too.";
}

function renderDuplicates() {
  const count = state.dataset ? state.dataset.duplicates : 0;
  $("#duplicates-setting").hidden = !count;
  if (count) $("#dup-note").textContent = `${fmt(count)} records repeat the title and year of an earlier record. The first of each is kept.`;
  else $("#exclude-duplicates").checked = false;
}

/* The brain ----------------------------------------------------------------- */

let lastAnalysisTicket = 0;

async function analyze() {
  const ticket = ++lastAnalysisTicket;
  if (!state.requirements) {
    updateActionBar();
    await refreshImpact();
    return;
  }
  const lead = $("#rules-lead");
  lead.textContent = "Reading your files...";
  state.analyzing = true;
  updateActionBar();
  try {
    const data = await apiJson("/api/analyze", { json: { session: state.session } });
    if (ticket !== lastAnalysisTicket) return;
    applyAnalysis(data);
  } catch (error) {
    lead.textContent = error.message;
  } finally {
    if (ticket === lastAnalysisTicket) {
      state.analyzing = false;
      updateActionBar();
    }
  }
}

function userHasEdited(kind) {
  return editors[kind].value.trim() !== "" && editors[kind].value !== state.suggested[kind];
}

function applyAnalysis(data) {
  state.analysis = data;
  const lead = $("#rules-lead");
  lead.textContent = state.dataset
    ? "We suggested these from your brief. Papers matching the left list are kept; papers matching the right list are left out. Edit anything, then run the screening."
    : "Upload your records in step 1 to see how many papers each line matches.";

  // Keep anything the person has typed. New suggestions wait behind Restore suggestions.
  for (const [kind, text] of [["retain", data.retain_text], ["noise", data.noise_text]]) {
    const edited = userHasEdited(kind);
    state.suggested[kind] = text || "";
    if (!edited) editors[kind].set(text || "");
    else editors[kind].render();
  }

  const warnings = $("#analysis-warnings");
  warnings.replaceChildren(...(data.warnings || []).map((w) => h("p", { text: w })));
  warnings.hidden = !(data.warnings || []).length;

  const engineNote = $("#engine-note");
  engineNote.textContent = data.engine_note || "";
  engineNote.hidden = !data.engine_note;

  renderFactors(data);
  renderEvidence();
  renderHints(data.hints || {});
  updateActionBar();
  refreshImpact();
}

function renderFactors(data) {
  const factors = data.factors || [];
  $("#factors-card").hidden = !factors.length;
  $("#engine-tag").textContent = "Found by TF-IDF on this computer";
  $("#factors").replaceChildren(
    ...factors.map((factor) => {
      const hits = factor.records;
      const empty = hits === 0;
      return h("span", {
        class: `factor${empty ? " is-empty" : ""}`,
        title: hits === null || hits === undefined ? factor.term : empty ? "No record in this dataset mentions this" : `${fmt(hits)} records mention this`,
      },
      factor.term,
      hits === null || hits === undefined ? null : h("b", { text: compact(hits) }));
    })
  );
}

function renderHints(hints) {
  const yearHint = $("#year-hint");
  const hasYear = hints.year_start !== undefined;
  const now = currentYears();
  const applied = hasYear && now.start === hints.year_start && (hints.year_end === undefined || now.end === hints.year_end);
  yearHint.hidden = !hasYear || applied;
  if (hasYear) {
    const range = hints.year_end !== undefined ? `${hints.year_start} to ${hints.year_end}` : `${hints.year_start} onward`;
    yearHint.replaceChildren(
      h("span", { text: `Your brief mentions ${range}.` }),
      h("button", {
        type: "button", class: "link", text: "Use these years",
        onclick: () => {
          $("#year-start").value = hints.year_start;
          if (hints.year_end !== undefined) $("#year-end").value = hints.year_end;
          yearHint.hidden = true;
          noteActivity("Filters", "Used the years your brief mentions", range);
          drawYears();
          onSettingChanged();
        },
      })
    );
  }
  const reviewsHint = $("#reviews-hint");
  const showReviews = hints.exclude_reviews && !$("#exclude-reviews").checked;
  reviewsHint.hidden = !showReviews;
  if (showReviews) {
    reviewsHint.replaceChildren(
      h("span", { text: "Your brief rules these out." }),
      h("button", {
        type: "button", class: "link", text: "Turn this on",
        onclick: () => {
          $("#exclude-reviews").checked = true;
          reviewsHint.hidden = true;
          noteActivity("Filters", "Left out books, book reviews and editorials, as your brief asks");
          onSettingChanged();
        },
      })
    );
  }
}

/* Noise evidence ---------------------------------------------------------- */

function noiseTerms() {
  const terms = new Set();
  for (const line of editors.noise.value.split("\n")) {
    const parsed = parseRuleLine(line);
    if (parsed) parsed.terms.forEach((t) => terms.add(t.toLowerCase()));
  }
  return terms;
}

const MANUAL_RULE = "Tags_You_Ticked";
// Names used by earlier versions, renamed when old settings are loaded.
const LEGACY_NAMES = [["Added_By_Hand_Tags", MANUAL_RULE], ["Other_Noise_Tags", "Other_Unrelated_Tags"], ["Ruled_Out_In_Requirements", "Ruled_Out_In_Your_Brief"]];

function renameLegacy(text) {
  let out = String(text || "");
  for (const [old, now] of LEGACY_NAMES) out = out.replace(new RegExp(`^(\\s*)${old}\\s*:`, "gm"), `$1${now}:`);
  return out;
}

function setNoiseTerm(term, include) {
  noteActivity("Topics", include ? `Left out the tag “${term}”` : `Took the tag “${term}” off the leave-out list`);
  const lines = editors.noise.value.split("\n");
  const lower = term.toLowerCase();
  if (include) {
    const index = lines.findIndex((line) => line.startsWith(`${MANUAL_RULE}:`) || line.startsWith("Added_By_Hand_Tags:"));
    if (index >= 0) {
      const parsed = parseRuleLine(lines[index]);
      lines[index] = formatRule(MANUAL_RULE, [...parsed.terms, term]);
    } else {
      if (lines.length === 1 && !lines[0].trim()) lines.length = 0;
      lines.push(formatRule(MANUAL_RULE, [term]));
    }
  } else {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const parsed = parseRuleLine(lines[i]);
      if (!parsed || !parsed.terms.some((t) => t.toLowerCase() === lower)) continue;
      const kept = parsed.terms.filter((t) => t.toLowerCase() !== lower);
      if (kept.length) lines[i] = formatRule(parsed.name || "Rule", kept);
      else lines.splice(i, 1);
    }
  }
  editors.noise.set(lines.join("\n"));
  onRulesEdited();
}

function syncEvidenceChecks() {
  const terms = noiseTerms();
  $$("#evidence-table input[data-tag], #side-list input[data-tag]").forEach((box) => {
    box.checked = terms.has(box.dataset.tag.toLowerCase());
  });
  syncThemeChecks();
}

// Side topics: tags whose papers are about the review's topic but in a context the brief never mentions, such as
// one kind of institution. The app cannot tell a side topic from part of the field, so none is ticked.
const SIDE_LIMIT = 24;

function sideTitle(item) {
  const tags = (item.examples || []).filter((t) => t.toLowerCase() !== item.tag.toLowerCase());
  const inTags = tags.length ? ` In tags such as ${tags.join(", ")}.` : "";
  return `${fmt(item.records)} papers.${inTags} ${fmt(item.also_retain)} of them also match a keep topic.`;
}

function renderSideTopics() {
  const evidence = (state.analysis && state.analysis.evidence) || [];
  const side = evidence.filter((e) => e.status === "side").slice(0, SIDE_LIMIT);
  const themes = (state.analysis && state.analysis.themes) || [];
  $("#side-topics").hidden = !side.length && !themes.length;
  updateRulesJump();
  $("#side-block").hidden = !side.length;
  const terms = noiseTerms();
  $("#side-list").replaceChildren(...side.map((item) => {
    const box = h("input", { type: "checkbox", checked: terms.has(item.tag.toLowerCase()), onchange: (event) => setNoiseTerm(item.tag, event.target.checked) });
    box.dataset.tag = item.tag;
    return h("label", { class: "chip chip--drop", title: sideTitle(item) }, box,
      h("span", {}, item.tag, h("small", { text: fmt(item.records) })));
  }));
  renderThemes(themes);
}

// Themes: words that travel together on the same papers and that the brief never uses (portal/themes.py). Ticking a
// theme puts all its words on one leave-out line named after it; ticking a word adds just that word to the line.
const THEMES_SHOWN = 8;

function renderThemes(themes) {
  $("#themes-block").hidden = !themes.length;
  $("#themes-n").textContent = themes.length ? `(${themes.length})` : "";
  const list = $("#themes-list");
  const more = $("#themes-more");
  const cards = themes.map((theme) => themeCard(theme));
  cards.forEach((card, i) => { card.hidden = i >= THEMES_SHOWN && !state.themesOpen; });
  list.replaceChildren(...cards);
  more.hidden = themes.length <= THEMES_SHOWN;
  more.textContent = state.themesOpen ? "Show fewer themes" : `Show all ${themes.length} themes`;
  more.onclick = () => {
    state.themesOpen = !state.themesOpen;
    renderThemes(themes);
  };
  syncThemeChecks();
}

function themeCard(theme) {
  const all = h("input", { type: "checkbox", class: "theme-all", "aria-label": `Leave out the whole theme ${theme.name}` });
  all.dataset.terms = JSON.stringify(theme.terms);
  all.addEventListener("change", () => {
    setNoiseTerms(theme.terms, all.checked, theme.line);
    noteActivity("Topics", all.checked ? `Left out the theme ${theme.name}` : `Took the theme ${theme.name} off the leave-out list`, theme.terms.join(", "));
  });
  const holder = h("div", { class: "src-papers theme-papers", hidden: true });
  const papers = h("button", { type: "button", class: "src-btn", "aria-expanded": "false" },
    h("span", { text: "Papers" }), h("span", { class: "chev", "aria-hidden": "true" }));
  papers.addEventListener("click", () => togglePaperList(papers, holder, theme.terms, "noise"));
  const words = theme.words.map((word) => {
    const box = h("input", { type: "checkbox", onchange: (event) => {
      setNoiseTerms([word.term], event.target.checked, theme.line);
      noteActivity("Topics", event.target.checked ? `Left out “${word.term}”` : `Took “${word.term}” off the leave-out list`, `From the theme ${theme.name}`);
      tickThemeWord(papers, holder, theme.terms, word.term, event.target.checked);
    } });
    box.dataset.tag = word.term;
    return h("label", { class: "chip chip--drop", title: `On ${fmt(word.papers)} papers` }, box,
      h("span", {}, word.term, h("small", { text: fmt(word.papers) })));
  });
  const keep = theme.also_keep
    ? h("span", { class: "src-pill src-pill--warn", title: "Papers that also match your keep list. Leaving the theme out would drop them too.",
      text: `${fmt(theme.also_keep)} also on keep list` })
    : null;
  return h("article", { class: `theme${theme.about_topic ? " theme--topic" : ""}` },
    h("header", { class: "theme-head" },
      h("label", { class: "theme-name" }, all, h("span", { text: theme.name })),
      h("span", { class: "src-pill src-pill--noise", text: `${fmt(theme.papers)} papers` }),
      keep,
      theme.about_topic
        ? h("span", { class: "theme-verdict theme-verdict--topic", title: "Its papers read as much like your brief as the rest: probably a setting, group or approach within your field. Leave it out only if your review excludes it.", text: "Mostly on your topic" })
        : theme.closeness !== undefined
          ? h("span", { class: "theme-verdict", title: "Its papers read clearly less like your brief than the rest. Check a few with Papers before leaving it out.", text: "Likely noise" })
          : null,
      papers),
    theme.examples && theme.examples.length
      ? h("p", { class: "theme-seen" }, "Seen as ", ...theme.examples.slice(0, 3).flatMap((p, i) => [i ? ", " : "", h("q", { text: p })]))
      : null,
    h("div", { class: "chips theme-words" }, ...words),
    holder);
}

async function tickThemeWord(button, holder, terms, word, on) {
  // Clicking a theme word also ticks its papers in the theme's list (opening the list first), ready to mark.
  if (on && button.getAttribute("aria-expanded") !== "true") await togglePaperList(button, holder, terms, "noise");
  const box = holder.querySelector(".paper-box--pick");
  if (!box || !box.tickWord) return;
  const n = await box.tickWord(word, on);
  if (on && n) toast(`Ticked the ${n === 1 ? "paper" : `${fmt(n)} papers`} with “${word}” below. Mark them Reject to leave them out, or Keep.`);
}

function syncThemeChecks() {
  const terms = noiseTerms();
  $$("#themes-list .theme-words input[data-tag]").forEach((box) => { box.checked = terms.has(box.dataset.tag.toLowerCase()); });
  $$("#themes-list .theme-all").forEach((box) => {
    const words = JSON.parse(box.dataset.terms || "[]");
    const on = words.filter((w) => terms.has(w.toLowerCase())).length;
    box.checked = on > 0 && on === words.length;
    box.indeterminate = on > 0 && on < words.length;
    box.closest(".theme").classList.toggle("is-out", on > 0);
  });
}

/* Things done on the page that change nothing on the server, noted for the audit trail's "What you did". */
function noteActivity(step, what, detail = "") {
  if (!state.session) return;
  apiJson("/api/activity", { json: { session: state.session, step, what: what.slice(0, 160), detail: detail.slice(0, 600) } }).catch(() => {});
}

function setNoiseTerms(words, include, lineName) {
  // Add words to (or take them off) the leave-out list in one edit. Added words go on the line `lineName`.
  const lines = editors.noise.value.split("\n");
  const present = noiseTerms();
  if (include) {
    const missing = words.filter((w) => !present.has(w.toLowerCase()));
    if (!missing.length) return;
    const index = lines.findIndex((line) => line.startsWith(`${lineName}:`));
    if (index >= 0) {
      const parsed = parseRuleLine(lines[index]);
      lines[index] = formatRule(lineName, [...parsed.terms, ...missing]);
    } else {
      if (lines.length === 1 && !lines[0].trim()) lines.length = 0;
      lines.push(formatRule(lineName, missing));
    }
  } else {
    const drop = new Set(words.map((w) => w.toLowerCase()));
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const parsed = parseRuleLine(lines[i]);
      if (!parsed || !parsed.terms.some((t) => drop.has(t.toLowerCase()))) continue;
      const kept = parsed.terms.filter((t) => !drop.has(t.toLowerCase()));
      if (kept.length) lines[i] = formatRule(parsed.name || "Rule", kept);
      else lines.splice(i, 1);
    }
  }
  editors.noise.set(lines.join("\n"));
  onRulesEdited();
}

const EVIDENCE_LIMIT = 60;

function renderEvidence() {
  const evidence = (state.analysis && state.analysis.evidence) || [];
  const card = $("#evidence-card");
  card.hidden = !evidence.length;
  if (!evidence.length) return;
  renderSideTopics();
  const noise = evidence.filter((e) => e.status === "noise");
  const side = evidence.filter((e) => e.status === "side");
  const other = evidence.filter((e) => e.status !== "noise" && e.status !== "side");
  $("#evidence-noise-label").textContent = `Suggested to leave out (${noise.length + side.length})`;
  $("#evidence-other-label").textContent = `Other frequent tags (${other.length})`;
  const view = state.evidenceView;
  const items = view === "noise" ? [...noise, ...side] : other;
  const fromTitles = state.analysis.tag_source === "titles";
  $("#evidence-hint").textContent = fromTitles
    ? "No subjects or keywords column was found, so these are frequent terms from titles. Tick a term to exclude records that contain it."
    : view === "noise"
      ? "Tags with no overlap with your brief are ticked. Side topics, whose papers also match your keep topics, are listed after them unticked. Tick or untick any."
      : "These stay in unless you tick them. Ticking adds the tag to the leave-out list.";
  const terms = noiseTerms();
  const body = $("#evidence-table tbody");
  const rows = items.slice(0, EVIDENCE_LIMIT).map((item) => {
      const box = h("input", {
        type: "checkbox", checked: terms.has(item.tag.toLowerCase()),
        onchange: (event) => setNoiseTerm(item.tag, event.target.checked),
      });
      box.dataset.tag = item.tag;
      box.setAttribute("aria-label", `Exclude records tagged ${item.tag}`);
      const overlapShare = item.records ? item.also_retain / item.records : 0;
      const detail = h("tr", { class: "src-detail", hidden: true }, h("td", { colSpan: 5 }));
      const word = h("button", { type: "button", class: "src-btn src-btn--small", "aria-expanded": "false", title: "Show the papers with this tag" },
        h("span", { text: "Papers" }), h("span", { class: "chev", "aria-hidden": "true" }));
      word.addEventListener("click", () => {
        detail.hidden = word.getAttribute("aria-expanded") === "true";
        togglePaperList(word, detail.firstChild, [item.tag], "noise");
      });
      return [h("tr", {},
        h("td", { class: "narrow" }, box),
        h("td", { class: "ev-tag" }, h("div", { class: "ev-tag-in" }, h("span", { text: item.tag }), word)),
        h("td", { class: "num", text: fmt(item.records) }),
        h("td", { class: `num${item.status === "noise" && overlapShare >= 0.5 ? " warn-count" : ""}`, text: fmt(item.also_retain) }),
        h("td", { text: item.status === "side" && (item.examples || []).length > 1 ? `${item.reason}. In tags such as ${item.examples.join(", ")}` : item.reason })),
        detail];
    }).flat();
  const firstSide = items.slice(0, EVIDENCE_LIMIT).findIndex((item) => item.status === "side");
  if (view === "noise" && firstSide >= 0) {
    rows.splice(firstSide * 2, 0, h("tr", { class: "evidence-group" }, h("td", { colSpan: 5, text: "Side topics: their papers also match your keep topics, so they are not ticked" })));
  }
  body.replaceChildren(...rows);
  if (!items.length) {
    body.replaceChildren(h("tr", {}, h("td", { colSpan: 5, class: "empty", text: view === "noise" ? "No tags were flagged as noise. Every frequent tag overlaps with your requirements." : "No other frequent tags." })));
  }
}

/* Settings, action bar ------------------------------------------------------ */

function gatherSettings() {
  const { start, end } = currentYears();
  return {
    year_start: Number.isNaN(start) ? null : start,
    year_end: Number.isNaN(end) ? null : end,
    custom_keywords: widgets.custom.values.join("; "),
    retain_rules: editors.retain.value,
    noise_rules: editors.noise.value,
    noise_in_abstract: $("#noise-in-abstract").checked,
    strict: $("#strict").checked,
    regions: $$("#regions input:checked").map((i) => i.value),
    exclude_reviews: $("#exclude-reviews").checked,
    exclude_duplicates: $("#exclude-duplicates").checked,
    exclude_nations: $("#exclude-nations").checked,
    nations: widgets.nations.values,
    exclude_universities: $("#exclude-universities").checked,
    university_mode: $("input[name=uni-mode]:checked").value,
    universities: widgets.universities.values,
    exclude_places: $("#exclude-places").checked,
    place_mode: $("input[name=geo-mode]:checked").value,
    places: widgets.places.values,
    check_affiliations: $("#check-affiliations").checked,
  };
}

function settingProblems(settings) {
  const problems = [];
  if (settings.year_start !== null && settings.year_end !== null && settings.year_start > settings.year_end) {
    problems.push("The start year is after the end year.");
  }
  if (settings.exclude_nations && !settings.nations.length) problems.push("Pick at least one nation to exclude, or turn that exclusion off.");
  if (settings.exclude_universities && settings.university_mode === "list" && !settings.universities.length) problems.push("Name at least one university to exclude, or turn that exclusion off.");
  if (settings.exclude_places && settings.place_mode === "list" && !settings.places.length) problems.push("Name at least one place to exclude, or turn that exclusion off.");
  if (settings.strict && !countRules(settings.retain_rules) && !settings.custom_keywords) problems.push("Strict matching needs at least one topic to keep or an extra keyword.");
  return problems;
}

function updateActionBar() {
  actionBarStatus();
  updateFooter();
}

function actionBarStatus() {
  const summary = $("#action-summary");
  const run = $("#run");
  if (!state.dataset) {
    summary.textContent = state.requirements ? "Now add your records to continue." : "Upload your records to begin.";
    run.disabled = true;
    return;
  }
  if (state.analyzing) {
    // Running now would skip the rules the brief is about to suggest.
    summary.textContent = "Reading your brief and suggesting rules...";
    run.disabled = true;
    return;
  }
  const settings = gatherSettings();
  const problems = settingProblems(settings);
  run.disabled = problems.length > 0;
  if (problems.length) {
    summary.textContent = problems[0];
    return;
  }
  const retain = countRules(settings.retain_rules) + (settings.custom_keywords ? 1 : 0);
  const noise = countRules(settings.noise_rules);
  let parts = `${fmt(state.dataset.records)} records · ${retain} ${retain === 1 ? "topic" : "topics"} to keep · ${noise} to leave out`;
  if (settings.strict) parts += " · strict matching";
  if (state.lastRun && STEPS.indexOf(state.step) > STEPS.indexOf("step-rules")) {
    parts = `${fmt(state.lastRun.retained)} of ${fmt(state.lastRun.total)} records retained`;
  }
  const changed = state.lastRunSignature !== null && state.lastRunSignature !== JSON.stringify(settings);
  summary.replaceChildren(parts, changed ? h("span", { class: "stale", text: " · Settings changed, run again to update." }) : "");
  run.textContent = state.lastRun ? "Run again" : "Run screening";
}

function onSettingChanged() {
  for (const picker of Object.values(pickers)) picker.sync();
  drawYears();
  updateActionBar();
}

function markResultsStale() {
  // New data or new columns make earlier results meaningless, and the server has dropped them.
  state.lastRun = null;
  state.lastRunSignature = null;
  $("#step-results").hidden = true;
  $("#step-ai").hidden = true;
  $("#step-papers").hidden = true;
  if (state.step === "step-results" || state.step === "step-ai" || state.step === "step-papers") goStep("step-files");
  else updateFooter();
}

/* Audit ---------------------------------------------------------------------- */

async function runAudit() {
  const run = $("#run");
  const settings = gatherSettings();
  run.classList.add("is-busy");
  run.disabled = true;
  $("#results-body").classList.add("is-stale");
  try {
    const data = await apiJson("/api/audit", { json: { session: state.session, ...settings } });
    state.lastRun = data;
    state.lastRunSignature = JSON.stringify(settings);
    state.history.currentId = data.history_id || "";
    refreshHistory();
    state.preview = { ...state.preview, tab: "retained", page: 1, q: "", filter: "" };
    $("#preview-search").value = "";
    $("input[name=tab][value=retained]").checked = true;
    renderResults(data);
    const section = $("#step-results");
    section.hidden = false;
    goStep("step-results");
    renderCharts(data);
    await loadRecords();
    await loadPrisma();
    loadLanguages();
    showPilot();
    if (state.reopenAi) {
      const ai = state.reopenAi;
      state.reopenAi = null;
      await restorePilot(ai);
    }
    updateFooter();
  } catch (error) {
    toast(error.message);
  } finally {
    run.classList.remove("is-busy");
    $("#results-body").classList.remove("is-stale");
    updateActionBar();
  }
}

function renderResults(data) {
  $("#m-total").textContent = fmt(data.total);
  $("#m-total-sub").textContent = "100% of the upload";
  $("#m-retained").textContent = fmt(data.retained);
  $("#m-retained-sub").textContent = `${pct(data.retained, data.total)} of records`;
  $("#m-excluded").textContent = fmt(data.excluded);
  $("#m-excluded-sub").textContent = `${pct(data.excluded, data.total)} of records`;

  const missing = $("#missing-years");
  missing.hidden = !data.missing_years;
  if (data.missing_years) {
    missing.textContent = `${fmt(data.missing_years)} records had no readable year, so the year range did not apply to them. They are identified in the workbook by an empty year.`;
  }

  const check = $("#check-note");
  check.hidden = !data.check;
  if (data.check) {
    $("#check-note-text").textContent = `${fmt(data.check)} left-out ${data.check === 1 ? "paper looks" : "papers look"} on-topic: `
      + `${data.check === 1 ? "its title is" : "their titles are"} on two or more of your keep topics, and only a leave-out word in `
      + `the abstract or keywords removed ${data.check === 1 ? "it" : "them"}. Check ${data.check === 1 ? "it" : "them"} before you trust the cut.`;
  }

  $("#tab-retained").textContent = `Retained (${fmt(data.retained)})`;
  $("#tab-rejected").textContent = `Rejected (${fmt(data.excluded)})`;

  const stagesCard = $("#stages-card");
  stagesCard.hidden = !data.stages.length;
  const peak = Math.max(1, ...data.stages.map((s) => s.count));
  $("#stages tbody").replaceChildren(
    ...data.stages.map((item) =>
      h("tr", { onclick: () => showStage(item.stage) },
        h("td", {}, h("button", { type: "button", text: item.stage, onclick: (event) => { event.stopPropagation(); showStage(item.stage); } })),
        h("td", { class: "num", text: fmt(item.count) }),
        h("td", { class: "num", text: pct(item.count, data.excluded) }),
        h("td", { class: "bar" }, h("span", { class: "track", style: "display:block" }, h("span", { class: "fill", style: `width:${(item.count / peak) * 100}%` })))
      )
    )
  );
}

function showStage(stage) {
  state.preview = { ...state.preview, tab: "rejected", page: 1, q: $("#preview-search").value.trim(), filter: stage };
  $("input[name=tab][value=rejected]").checked = true;
  loadRecords();
  $("#preview").scrollIntoView({ block: "start" });
}

/* Charts --------------------------------------------------------------------- */

const charts = {};
const CHART_FONT = '"Inter", "Segoe UI", system-ui, sans-serif';

function barOption(labels, values, colors, total) {
  const longest = Math.max(...labels.map((l) => l.length), 4);
  const leftSpace = Math.min(190, 24 + longest * 7);
  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT },
    grid: { left: leftSpace, right: 86, top: 8, bottom: 8 },
    tooltip: {
      trigger: "item",
      backgroundColor: "#0F1B4C",
      borderWidth: 0,
      textStyle: { color: "#fff", fontFamily: CHART_FONT, fontSize: 13 },
      formatter: (p) => {
        // The tooltip is built from escaped text, because labels can come from user rules.
        const box = document.createElement("div");
        box.textContent = `${p.name}: ${fmt(p.value)} (${pct(p.value, total)})`;
        return box.innerHTML;
      },
    },
    xAxis: { type: "value", show: false, max: (v) => v.max || 1 },
    yAxis: {
      type: "category",
      inverse: true,
      data: labels,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: "#C9CEDB" } },
      axisLabel: { color: "#1B2442", fontSize: 13, width: leftSpace - 16, overflow: "truncate", margin: 10 },
    },
    series: [{
      type: "bar",
      barMaxWidth: 24,
      data: values.map((value, index) => ({
        value,
        itemStyle: { color: colors[index], borderRadius: [0, 4, 4, 0] },
      })),
      label: {
        show: true,
        position: "right",
        color: "#1B2442",
        fontSize: 13,
        formatter: (p) => fmt(p.value),
      },
      emphasis: { disabled: true },
    }],
  };
}

function drawChart(id, labels, values, colors, total, description) {
  const node = $(id);
  // Sized to its contents so no bar is squeezed and nothing clips.
  node.style.height = `${Math.max(120, labels.length * 42 + 20)}px`;
  node.setAttribute("aria-label", description);
  if (!charts[id]) charts[id] = echarts.init(node, null, { renderer: "svg" });
  charts[id].setOption(barOption(labels, values, colors, total), true);
  charts[id].resize();
}

function renderCharts(data) {
  drawChart(
    "#chart-status",
    ["Retained", "Rejected"],
    [data.retained, data.excluded],
    ["#0F1B4C", "#D71440"],
    data.total,
    `${fmt(data.retained)} records retained and ${fmt(data.excluded)} records rejected.`
  );
  const pillars = data.pillars.length ? data.pillars : [{ name: "No retained records", count: 0 }];
  drawChart(
    "#chart-pillars",
    pillars.map((p) => p.name),
    pillars.map((p) => p.count),
    pillars.map((p) => (p.name === "Unclassified" ? "#9AA2B5" : "#0F1B4C")),
    data.retained,
    pillars.map((p) => `${p.name}: ${fmt(p.count)}`).join(". ")
  );
}

window.addEventListener("resize", () => Object.values(charts).forEach((chart) => chart.resize()));

/* Preview --------------------------------------------------------------------- */

function highlighted(text, spans) {
  const parts = [];
  let cursor = 0;
  for (const [start, end, kind] of spans || []) {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(h("mark", { class: kind === "noise" ? "noise" : "retain", text: text.slice(start, end) }));
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

function renderFilter() {
  const select = $("#preview-filter");
  const { tab, filter } = state.preview;
  const run = state.lastRun;
  const label = $("#preview-filter-label");
  let options;
  if (tab === "rejected") {
    label.textContent = "Filter by reason";
    options = [{ value: "", text: "All reasons" }, ...run.stages.map((s) => ({ value: s.stage, text: `${s.stage} (${fmt(s.count)})` }))];
    if (run.check) options.splice(1, 0, { value: CHECK_FILTER, text: `Worth a second look (${fmt(run.check)})` });
  } else {
    label.textContent = "Filter by topic";
    options = [{ value: "", text: "All topics" }, ...run.pillars.map((p) => ({ value: p.name, text: `${p.name} (${fmt(p.count)})` }))];
  }
  select.replaceChildren(...options.map((o) => h("option", { value: o.value, text: o.text, selected: o.value === filter })));
}

let recordsTicket = 0;
const CHECK_FILTER = "__check__";

async function loadRecords() {
  const ticket = ++recordsTicket;
  const { tab, page, q, filter, sort, decision, doctype, lang } = state.preview;
  renderFilter();
  const params = new URLSearchParams({ session: state.session, tab, page, size: 25, q, sort, decision, doc_type: doctype, lang });
  if (filter === CHECK_FILTER) params.set("check", "true");
  else if (filter) params.set(tab === "rejected" ? "stage" : "pillar", filter);
  let data;
  try {
    data = await apiJson(`/api/records?${params}`);
  } catch (error) {
    toast(error.message);
    return;
  }
  if (ticket !== recordsTicket) return;
  state.preview.page = data.page;
  const body = $("#records tbody");
  body.replaceChildren(...data.rows.flatMap(recordRows));
  const empty = $("#records-empty");
  empty.hidden = data.rows.length > 0;
  $("#records").hidden = data.rows.length === 0;
  const filtered = q || filter || decision || doctype || lang;
  if (!data.rows.length) {
    if (filtered) empty.textContent = "No records match. Clear the search or filter to see more.";
    else if (tab === "shortlist") empty.textContent = "Nothing is on the shortlist yet. Mark papers Keep or Maybe in the Retained tab.";
    else empty.textContent = tab === "retained" ? "No papers were retained. Loosen a filter or shorten the leave-out list, then run again." : "No records were rejected.";
  }
  const note = $("#query-note");
  note.textContent = data.query_note || "";
  note.hidden = !data.query_note;
  renderPager(data);
  restoreRecordFocus();
}

function recordRows(row) {
  const meta = [row.year, row.source, row.citations !== null && row.citations !== undefined ? `cited by ${fmt(row.citations)}` : "", row.origin]
    .filter((v) => v !== null && v !== undefined && v !== "")
    .join(" · ");
  const detail = h("tr", { class: "rec-detail", hidden: true },
    h("td", { colSpan: 5 }, h("dl", { class: "rec-fields" })));
  const toggle = () => {
    const open = detail.hidden;
    detail.hidden = !open;
    summary.classList.toggle("is-open", open);
    titleButton.setAttribute("aria-expanded", String(open));
    const list = $("dl", detail);
    if (open && !list.childElementCount) {
      const translated = h("div", { class: "rec-translated", hidden: true });
      list.before(translated);
      loadRecordTranslation(row, translated);
      if (row.why) {
        list.before(h("p", { class: `rec-reason${row.check ? " is-check" : ""}` }, row.why));
        list.append(h("dt", { text: "Rule that decided it" }), h("dd", { class: "rec-rule", text: row.proof }));
      }
      list.append(h("dt", { text: "Row in your file" }), h("dd", { text: row.origin || String(row.row) }));
      if (row.doi) list.append(h("dt", { text: "DOI" }), h("dd", {}, h("a", { href: `https://doi.org/${row.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")}`, target: "_blank", rel: "noopener", text: row.doi })));
      if (row.regions) list.append(h("dt", { text: "Detected regions" }), h("dd", { text: row.regions }));
      for (const cell of row.cells) {
        const content = highlighted(cell.value, cell.spans);
        if (cell.truncated) content.push(" [preview cut here, the full text is in the workbook]");
        list.append(h("dt", { text: cell.column }), h("dd", {}, content));
      }
    }
  };
  const titleText = row.title || "(no title)";
  const titleButton = h("button", { type: "button", class: "rec-title", onclick: (event) => { event.stopPropagation(); toggle(); } }, highlighted(titleText, row.title ? row.title_spans : []));
  titleButton.setAttribute("aria-expanded", "false");
  const summary = h("tr", { class: "rec-row", tabindex: "0", "data-index": String(row.index), onclick: toggle },
    h("td", { class: "num" }, h("span", { class: "score", text: String(row.score) })),
    h("td", {}, titleButton, translationLine(row), meta ? h("span", { class: "rec-meta", text: meta }) : null),
    h("td", {}, row.pillar, row.priority ? h("span", { class: "priority", text: "Priority region" }) : null),
    h("td", { class: "rec-why-cell" },
      row.check ? h("span", { class: "check-pill", title: "Left out by a word in the abstract or keywords, though the title is on your topic", text: "Check" }) : null,
      h("span", { class: "rec-why", title: row.proof, text: row.why || row.proof })),
    h("td", {}, decisionButtons(row))
  );
  summary.recordRow = row;
  return [summary, detail];
}

/* Screening with the keyboard: arrows move between papers, Enter opens one, K, M and R decide and go to the next. */
function wireRecordKeys() {
  const table = $("#records");
  table.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tr = event.target.closest && event.target.closest("tr.rec-row");
    if (!tr || event.target !== tr) return;
    const rows = $$("#records tr.rec-row");
    const at = rows.indexOf(tr);
    const key = event.key.toLowerCase();
    if (key === "arrowdown" || key === "arrowup") {
      event.preventDefault();
      const next = rows[at + (key === "arrowdown" ? 1 : -1)];
      if (next) next.focus();
      return;
    }
    if (key === "enter" || key === " ") {
      event.preventDefault();
      tr.click();
      return;
    }
    const value = { k: "keep", m: "maybe", r: "reject" }[key];
    if (!value) return;
    event.preventDefault();
    const row = tr.recordRow;
    const next = rows[at + 1];
    state.keyFocus = next ? Number(next.dataset.index) : Number(tr.dataset.index);
    const auto = !row.decision && row.status && row.status !== "Retained";
    if (row.decision === value || (auto && value === "reject")) {
      if (next) next.focus();
      return;
    }
    decide([row.index], value);
  });
}

function restoreRecordFocus() {
  if (state.keyFocus === undefined || state.keyFocus === null) return;
  const target = $(`#records tr.rec-row[data-index="${state.keyFocus}"]`) || $("#records tr.rec-row");
  state.keyFocus = null;
  if (target) target.focus({ preventScroll: false });
}

/* Other languages ------------------------------------------------------------- */

/* Translating in the browser: Chrome and Edge (on a computer) have a translator built in, which runs on this computer
   once a language is downloaded. Used when the offline engine isn't installed, which includes the web version. */
const BT = {
  ok: typeof globalThis.Translator !== "undefined" && typeof globalThis.Translator.create === "function",
  status: {},        // language code -> "available" | "downloadable" | "downloading" | "unavailable"
  translators: {},   // language code -> a ready translator
  work: {},          // language code -> { done, total, error, running }
};
const BT_CODE = { nb: "no", nn: "no", iw: "he" };
const btCode = (code) => BT_CODE[code] || code;

async function btCheck(codes) {
  if (!BT.ok) return;
  await Promise.all(codes.map(async (code) => {
    if (BT.translators[code]) { BT.status[code] = "available"; return; }
    try {
      BT.status[code] = await Translator.availability({ sourceLanguage: btCode(code), targetLanguage: "en" });
    } catch {
      BT.status[code] = "unavailable";
    }
  }));
}

function btTranslator(code, onProgress) {
  // Must start straight from a click when the language still has to be downloaded.
  if (BT.translators[code]) return Promise.resolve(BT.translators[code]);
  const pending = Translator.create({
    sourceLanguage: btCode(code), targetLanguage: "en",
    monitor(m) { m.addEventListener("downloadprogress", (e) => onProgress && onProgress(e.loaded)); },
  }).then((t) => { BT.translators[code] = t; BT.status[code] = "available"; return t; });
  BT.translators[code] = null;
  return pending;
}

async function btTranslate(translator, text) {
  try {
    return (await translator.translate(text)).trim();
  } catch (error) {
    // Very long text: a sentence at a time.
    const parts = text.split(/(?<=[.!?;])\s+/).filter(Boolean);
    if (parts.length < 2) throw error;
    const out = [];
    for (const part of parts) out.push((await translator.translate(part)).trim());
    return out.join(" ");
  }
}

async function btSave(code, pairs) {
  if (!Object.keys(pairs).length) return;
  await apiJson("/api/translations", { json: { session: state.session, code, pairs } });
}

async function btTranslateLanguage(code, translatorPromise) {
  const work = BT.work[code] = { done: 0, total: 0, running: true, error: "", downloading: false };
  const redraw = () => state.languages.data && renderLanguages(state.languages.data);
  try {
    const translator = await (translatorPromise || btTranslator(code, (loaded) => { work.downloading = loaded < 1; work.loaded = loaded; redraw(); }));
    work.downloading = false;
    const todo = await apiJson(`/api/translate-todo?session=${state.session}&code=${code}`);
    work.total = todo.texts.length;
    redraw();
    let pairs = {};
    for (const text of todo.texts) {
      pairs[text] = await btTranslate(translator, text);
      work.done += 1;
      if (Object.keys(pairs).length >= 20) { await btSave(code, pairs); pairs = {}; redraw(); }
    }
    await btSave(code, pairs);
  } catch (error) {
    work.error = error && error.name === "NotAllowedError"
      ? "Click Translate again to download this language."
      : `Couldn't translate: ${(error && error.message) || error}`;
    if (BT.translators[code] === null) delete BT.translators[code];
  } finally {
    work.running = false;
  }
}

async function btTranslateLanguages(codes) {
  // Start every translator now, while the click still counts, then translate one language at a time.
  const starts = Object.fromEntries(codes.map((code) => [code, btTranslator(code, (loaded) => {
    const work = BT.work[code] || (BT.work[code] = { done: 0, total: 0, running: true, error: "" });
    work.downloading = loaded < 1;
    work.loaded = loaded;
    if (state.languages.data) renderLanguages(state.languages.data);
  })]));
  for (const promise of Object.values(starts)) promise.catch(() => {});
  for (const code of codes) await btTranslateLanguage(code, starts[code]);
  await loadLanguages(false);
  loadRecords();
}

async function btTranslateTitle(row, host) {
  const button = host.querySelector("button");
  if (button) { button.disabled = true; button.textContent = "Translating…"; }
  try {
    const translator = await btTranslator(row.lang);
    const english = await btTranslate(translator, row.title);
    await btSave(row.lang, { [row.title]: english });
    row.title_en = english;
    host.replaceWith(translationLine(row));
  } catch (error) {
    if (button) { button.disabled = false; button.textContent = "Translate"; }
    toast(error && error.name === "NotAllowedError" ? "Click Translate again to download this language." : `Couldn't translate: ${(error && error.message) || error}`);
  }
}

const googleTranslateUrl = (lang, text) =>
  `https://translate.google.com/?sl=${encodeURIComponent(lang || "auto")}&tl=en&op=translate&text=${encodeURIComponent(text.slice(0, 4500))}`;

function translationLine(row) {
  if (!row.lang || row.lang === "en") return null;
  const stop = (event) => event.stopPropagation();
  const badge = h("span", { class: "lang-badge", text: row.lang_name, title: `Title detected as ${row.lang_name}` });
  if (row.title_en) {
    return h("span", { class: "rec-english", lang: "en" }, badge, h("span", { class: "rec-english-text", text: row.title_en }));
  }
  const canHere = BT.ok && BT.status[row.lang] && BT.status[row.lang] !== "unavailable" && !row.can_translate;
  const line = h("span", { class: "rec-english is-missing" }, badge,
    canHere
      ? h("button", { type: "button", class: "link", text: "Translate", title: "Translate this title here, with your browser's built-in translator",
        onclick: (event) => { stop(event); btTranslateTitle(row, line); } })
      : h("button", { type: "button", class: "link", text: WEB && !BT.ok ? "How to translate" : "Translate offline", onclick: (event) => { stop(event); showLanguageCard(); } }),
    h("a", { class: "link ext", href: googleTranslateUrl(row.lang, row.title), target: "_blank", rel: "noopener noreferrer",
      title: "Opens Google Translate in a new tab. The title is sent to Google.", onclick: stop, text: "Google Translate" }));
  return line;
}

async function loadRecordTranslation(row, host, known = null) {
  let data = known;
  if (!data) {
    try {
      data = await apiJson(`/api/translate-record?session=${state.session}&row=${row.index}`);
    } catch {
      return;
    }
  }
  const parts = [];
  if (data.title_en && data.title_lang !== "en") parts.push(h("dt", { text: "Title in English" }), h("dd", { lang: "en", text: data.title_en }));
  if (data.abstract_en && data.abstract_lang !== "en") parts.push(h("dt", { text: "Abstract in English" }), h("dd", { lang: "en", text: data.abstract_en }));
  const missing = data.missing || [];
  if (missing.length) await btCheck(missing);
  const here = BT.ok && missing.length && missing.every((code) => BT.status[code] && BT.status[code] !== "unavailable");
  if (here) {
    parts.push(h("dt", { text: "Translation" }), h("dd", {},
      `This record is in ${data.missing_names.join(" and ")}. `,
      h("button", { type: "button", class: "btn btn--small", text: "Translate this record", onclick: (event) => translateRecordHere(event, data, row, host) })));
  } else if (missing.length && !WEB) {
    parts.push(h("dt", { text: "Translation" }), h("dd", {},
      `This record is in ${data.missing_names.join(" and ")}. `,
      h("button", { type: "button", class: "link", text: "Download the model", onclick: showLanguageCard }),
      " to translate it on this computer."));
  }
  if (!parts.length) return;
  host.replaceChildren(h("p", { class: "rec-translated-head", text: "Machine translation, made on this computer" }), h("dl", { class: "rec-fields" }, parts));
  host.hidden = false;
}

async function translateRecordHere(event, data, row, host) {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Translating…";
  try {
    const jobs = [];
    if (!data.title_en && data.title && data.title_lang !== "en") jobs.push(["title_en", data.title_lang, data.title]);
    if (!data.abstract_en && data.abstract && data.abstract_lang !== "en") jobs.push(["abstract_en", data.abstract_lang, data.abstract]);
    const starts = jobs.map(([, code]) => btTranslator(code));  // all started from the click
    for (let i = 0; i < jobs.length; i++) {
      const [key, code, text] = jobs[i];
      const english = await btTranslate(await starts[i], text);
      await btSave(code, { [text]: english });
      data[key] = english;
    }
    data.missing = [];
    data.missing_names = [];
    if (data.title_en) row.title_en = data.title_en;
    await loadRecordTranslation(row, host, data);
  } catch (error) {
    button.disabled = false;
    button.textContent = "Translate this record";
    toast(error && error.name === "NotAllowedError" ? "Click again to download this language." : `Couldn't translate: ${(error && error.message) || error}`);
  }
}

function renderLanguageFilter() {
  const others = ((state.dataset && state.dataset.languages) || []).filter((l) => l.code !== "en");
  const select = $("#preview-lang");
  $("#preview-lang-field").hidden = !others.length;
  select.replaceChildren(
    h("option", { value: "", text: "Any language" }),
    h("option", { value: "en", text: "English only" }),
    h("option", { value: "other", text: `Not in English (${fmt(others.reduce((n, l) => n + l.count, 0))})` }),
    ...others.map((l) => h("option", { value: l.code, text: `${l.name} (${fmt(l.count)})` })),
  );
  if (![...select.options].some((o) => o.value === state.preview.lang)) state.preview.lang = "";
  select.value = state.preview.lang;
}

function showLanguageCard() {
  const card = $("#lang-card");
  if (card.hidden) return toast("Run the screening to set up translations.");
  card.open = true;
  card.scrollIntoView({ block: "center", behavior: "smooth" });
  card.classList.add("is-flash");
  setTimeout(() => card.classList.remove("is-flash"), 1600);
}

async function loadLanguages(checkDownloads = true) {
  if (!state.dataset) return;
  let data;
  try {
    data = await apiJson(`/api/languages?session=${state.session}&check_downloads=${checkDownloads}`);
  } catch (error) {
    showError("#lang-error", error.message);
    return;
  }
  const before = state.languages.data;
  state.languages.data = data;
  const known = JSON.stringify(BT.status);
  if (!data.engine) await btCheck(data.languages.filter((l) => l.code !== "en").map((l) => l.code));
  renderLanguages(data);
  if (JSON.stringify(BT.status) !== known) loadRecords();  // titles can now get a Translate button
  // Refresh the visible titles when a model has just been installed or a bulk run finished.
  const installedNow = data.languages.filter((l) => l.installed).map((l) => l.code).join();
  const installedBefore = before ? before.languages.filter((l) => l.installed).map((l) => l.code).join() : installedNow;
  const jobFinished = before && before.job && before.job.state === "running" && data.job.state !== "running";
  if (installedNow !== installedBefore || jobFinished) loadRecords();
  clearTimeout(state.languages.poll);
  const busy = data.languages.some((l) => l.download && ["queued", "downloading", "installing"].includes(l.download.state)) || data.job.state === "running";
  if (busy) state.languages.poll = setTimeout(() => loadLanguages(false), 900);
}

function renderLanguages(data) {
  const others = data.languages.filter((l) => l.code !== "en");
  const card = $("#lang-card");
  card.hidden = !others.length;
  if (!others.length) return;
  const total = others.reduce((n, l) => n + l.count, 0);
  $("#lang-summary").textContent = `${fmt(total)} ${total === 1 ? "title" : "titles"} in ${others.length} ${others.length === 1 ? "language" : "languages"}: ${others.slice(0, 4).map((l) => l.name).join(", ")}${others.length > 4 ? "…" : ""}`;
  const notEnglish = `${fmt(total)} ${total === 1 ? "title is" : "titles are"} not in English.`;
  const intro = data.engine
    ? `${notEnglish} Translations are made on this computer, so nothing is sent anywhere. Each language needs a one-time model download of about 100 MB.`
    : BT.ok
      ? `${notEnglish} Your browser has a translator built in: click Translate for a language and its titles get English versions right here. The first time, the browser downloads that language (once). After that it translates on this computer, without sending the titles anywhere. The English goes into the workbook's title_english column.`
      : WEB
        ? `${notEnglish} To translate them here, open the portal in Chrome or Edge on a computer: both have a translator built in. In this browser, use the Google Translate link on each record.`
        : `${notEnglish} To translate them here, open the portal in Chrome or Edge, which have a translator built in, or install the offline engine (see "Translations" in the README). Until then, each record has a Google Translate link.`;
  $("#lang-intro").textContent = intro;
  showError("#lang-error", data.index_error || "");
  $("#lang-table tbody").replaceChildren(...others.map((l) => h("tr", {},
    h("td", {}, h("button", { type: "button", class: "link", text: l.name, title: `Show only ${l.name} records`, onclick: () => filterLanguage(l.code) })),
    h("td", { class: "num", text: fmt(l.count) }),
    h("td", {}, languageAction(l, data)))));
  if (!data.engine) { renderBrowserTranslateAll(others); $("#lang-folder").textContent = ""; return; }
  const ready = others.filter((l) => l.installed);
  const button = $("#translate-all");
  const job = data.job || {};
  button.hidden = !ready.length;
  button.disabled = job.state === "running";
  const readyCount = ready.reduce((n, l) => n + l.count, 0);
  button.textContent = `Translate all ${fmt(readyCount)} ${ready.length === 1 ? ready[0].name : ""} titles`.replace(/\s+/g, " ");
  const status = $("#translate-status");
  if (job.state === "running") status.textContent = `Translating ${fmt(job.done)} of ${fmt(job.total)} titles...`;
  else if (job.state === "done" && job.total) status.textContent = `${fmt(job.total)} titles translated. They are in the workbook's title_english column.`;
  else if (job.state === "error") status.textContent = job.error;
  else status.textContent = ready.length ? "Titles get English versions as you browse. This does them all, so every one is in the workbook." : "";
  $("#lang-folder").textContent = data.engine ? `Models are saved in ${data.models_folder}` : "";
}

function renderBrowserTranslateAll(others) {
  const button = $("#translate-all");
  const status = $("#translate-status");
  const running = Object.values(BT.work).some((w) => w.running);
  const ready = BT.ok ? others.filter((l) => ["available", "downloadable", "downloading"].includes(BT.status[l.code]) && (l.translated || 0) < l.count) : [];
  const left = ready.reduce((n, l) => n + l.count - (l.translated || 0), 0);
  button.hidden = !ready.length;
  button.disabled = running;
  button.textContent = ready.length === 1 ? `Translate all ${fmt(left)} ${ready[0].name} titles` : `Translate all ${fmt(left)} titles`;
  const done = others.reduce((n, l) => n + (l.translated || 0), 0);
  status.textContent = running ? "Translating in your browser…"
    : done ? `${fmt(done)} titles have English versions. They show on the records and in the workbook's title_english column.`
      : "";
}

function browserLanguageAction(l) {
  const work = BT.work[l.code];
  const total = l.count;
  const translated = l.translated || 0;
  if (work && work.running) {
    if (work.downloading || !work.total) {
      const pctDone = Math.round((work.loaded || 0) * 100);
      return h("span", { class: "lang-state" },
        h("span", { class: "lang-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pctDone), "aria-label": `${l.name} download` },
          h("span", { style: `width:${pctDone}%` })),
        h("span", { class: "hint", text: work.downloading ? `Downloading ${l.name}… ${pctDone}%` : "Starting…" }));
    }
    const pctDone = Math.round((work.done / Math.max(1, work.total)) * 100);
    return h("span", { class: "lang-state" },
      h("span", { class: "lang-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pctDone), "aria-label": `${l.name} translation` },
        h("span", { style: `width:${pctDone}%` })),
      h("span", { class: "hint", text: `Translating ${fmt(work.done)} of ${fmt(work.total)}` }));
  }
  if (translated >= total) return h("span", { class: "lang-state" }, h("span", { class: "lang-ok", text: `All ${fmt(total)} translated` }));
  if (!BT.ok) return h("span", { class: "hint", text: WEB ? "Needs Chrome or Edge on a computer" : "Engine not installed" });
  const availability = BT.status[l.code];
  if (!availability || availability === "unavailable") {
    return h("span", { class: "hint", text: "Your browser can't translate this language. Use Google Translate on each record." });
  }
  return h("span", { class: "lang-state" },
    h("button", { type: "button", class: "btn btn--small", text: translated ? `Translate the other ${fmt(total - translated)}` : "Translate",
      onclick: () => btTranslateLanguages([l.code]) }),
    h("span", { class: "hint", text: work && work.error ? work.error : translated ? `${fmt(translated)} done` : availability === "downloadable" ? "Downloads the language once" : "" }));
}

function languageAction(l, data) {
  if (!data.engine) return browserLanguageAction(l);
  const d = l.download;
  if (l.installed) {
    return h("span", { class: "lang-state" }, h("span", { class: "lang-ok", text: "Installed" }),
      h("button", { type: "button", class: "link danger", text: "Remove", "aria-label": `Remove the ${l.name} model`, onclick: () => removeLanguage(l) }));
  }
  if (d && ["queued", "downloading", "installing"].includes(d.state)) {
    const pctDone = d.total ? Math.round((d.received / d.total) * 100) : 0;
    const label = d.state === "installing" ? "Installing..." : d.total ? `Downloading ${sizeLabel(d.received)} of ${sizeLabel(d.total)}` : "Starting download...";
    return h("span", { class: "lang-state" },
      h("span", { class: "lang-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pctDone), "aria-label": `${l.name} download` },
        h("span", { style: `width:${d.state === "installing" ? 100 : pctDone}%` })),
      h("span", { class: "hint", text: label }));
  }
  if (!l.downloadable) return h("span", { class: "hint", text: data.index_error ? "Unavailable offline" : "No model for this language" });
  return h("span", { class: "lang-state" },
    h("button", { type: "button", class: "btn btn--small", text: d && d.state === "error" ? "Try again" : "Download model", onclick: () => installLanguage(l) }),
    d && d.state === "error" ? h("span", { class: "error-text", text: d.error }) : null);
}

async function installLanguage(l) {
  try {
    await apiJson("/api/languages/install", { json: { code: l.code } });
  } catch (error) {
    toast(error.message);
  }
  loadLanguages(false);
}

async function removeLanguage(l) {
  try {
    await api(`/api/languages/${l.code}`, { method: "DELETE" });
  } catch (error) {
    toast(error.message);
  }
  await loadLanguages(false);
  loadRecords();
}

async function translateAll() {
  const data = state.languages.data;
  if (data && !data.engine) {
    const codes = data.languages.filter((l) => l.code !== "en" && ["available", "downloadable", "downloading"].includes(BT.status[l.code]) && (l.translated || 0) < l.count).map((l) => l.code);
    if (codes.length) await btTranslateLanguages(codes);
    return;
  }
  try {
    await apiJson("/api/translate-all", { json: { session: state.session } });
  } catch (error) {
    toast(error.message);
  }
  loadLanguages(false);
}

function filterLanguage(code) {
  state.preview.lang = code;
  state.preview.page = 1;
  $("#preview-lang").value = code;
  loadRecords();
  $("#preview").scrollIntoView({ block: "start", behavior: "smooth" });
}

const DECISION_TEXT = { keep: "Keep", maybe: "Maybe", reject: "Reject" };

function decisionButtons(row) {
  const current = row.decision || "";
  // A paper the screening left out shows Reject already, without storing a decision (the workbook keeps the
  // screening's own reason). Keep or Maybe brings it back for review.
  const auto = !current && row.status && row.status !== "Retained";
  const make = (value) => {
    const isAuto = auto && value === "reject";
    return h("button", {
      type: "button",
      class: `dec dec--${value}${isAuto ? " is-auto" : ""}`,
      "aria-pressed": String(current === value || isAuto),
      text: DECISION_TEXT[value],
      title: isAuto ? `Left out by the screening (${row.stage || "rules"}). Click Keep or Maybe to bring it back.`
        : current === value ? `Marked ${DECISION_TEXT[value]}. Click again to clear.` : `Mark as ${DECISION_TEXT[value]}`,
      onclick: (event) => {
        event.stopPropagation();
        if (isAuto) {
          toast("Already left out by the screening. Click Keep or Maybe to bring it back.");
          return;
        }
        decide([row.index], current === value ? "clear" : value);
      },
    });
  };
  return h("div", { class: "decide" },
    make("keep"), make("maybe"), make("reject"),
    h("button", { type: "button", class: "dec dec--similar", text: "Similar", title: "Find papers like this one",
      onclick: (event) => { event.stopPropagation(); findSimilar(row); } }));
}

async function decide(rows, decision) {
  try {
    await apiJson("/api/decision", { json: { session: state.session, rows, decision } });
    await loadPrisma();
    await loadRecords();
  } catch (error) {
    toast(error.message);
  }
}

async function loadPrisma() {
  if (!state.session || !state.lastRun) return;
  try {
    renderPrisma(await apiJson(`/api/prisma?session=${state.session}`));
  } catch (error) {
    toast(error.message);
  }
}

function renderPrisma(p) {
  $("#prisma-card").hidden = false;
  const rows = [
    ["Records identified", p.identified],
    ["Duplicates removed", p.duplicates_removed],
    ["Records screened", p.screened],
    ...Object.entries(p.excluded_by_stage).map(([stage, count]) => [`Excluded: ${stage}`, count]),
    ["Retained after screening", p.retained],
    ["Reviewed: Keep", p.reviewed_keep],
    ["Reviewed: Maybe", p.reviewed_maybe],
    ["Reviewed: Reject", p.reviewed_reject],
    ["Retained, not yet reviewed", p.not_yet_reviewed],
  ];
  $("#prisma tbody").replaceChildren(...rows.map(([label, value]) =>
    h("tr", {}, h("td", { text: label }), h("td", { class: "num", text: fmt(value) }))));
  $("#tab-shortlist").textContent = `Shortlist (${fmt(p.reviewed_keep + p.reviewed_maybe)})`;
}

async function findSimilar(row) {
  try {
    const data = await apiJson(`/api/similar?session=${state.session}&row=${row.index}&count=15`);
    $("#similar-card").hidden = false;
    $("#similar-title").textContent = `Papers like: ${row.title || "this record"}`;
    $("#similar-count").textContent = data.rows.length
      ? `${data.rows.length} closest matches, most similar first. The match is word overlap, not a judgement of quality.`
      : "No other records share enough words with this one.";
    $("#similar-table tbody").replaceChildren(...data.rows.flatMap((r) => recordRows({
      ...r,
      score: Math.round(r.similarity * 100),
      proof: `${r.status}. Match ${Math.round(r.similarity * 100)}%. ${r.proof}`,
    })));
    $("#similar-card").scrollIntoView({ block: "start" });
  } catch (error) {
    toast(error.message);
  }
}

async function saveResponse(response, fallbackName) {
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/);
  const link = h("a", { href: URL.createObjectURL(blob), download: match ? match[1] : fallbackName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

async function downloadRefs(format) {
  try {
    const response = await api(`/api/export/refs?session=${state.session}&which=keep&format=${format}`);
    await saveResponse(response, format === "ris" ? "shortlist.ris" : "shortlist.bib");
  } catch (error) {
    toast(error.message);
  }
}

function saveSettingsFile() {
  if (!state.session) return;
  const payload = { format: "screening-portal-settings", version: 1, saved: new Date().toISOString(), settings: gatherSettings() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const link = h("a", { href: URL.createObjectURL(blob), download: "screening_settings.json" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

async function loadSettingsFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== "screening-portal-settings" || !data.settings) {
      throw new Error("That is not a settings file saved by this portal.");
    }
    applySettings(data.settings);
    toast("Settings loaded. Run the screening to apply them.");
  } catch (error) {
    toast(error.message);
  }
}

function setChecked(id, value) {
  const box = $(id);
  if (!box) return;
  box.checked = Boolean(value);
  box.dispatchEvent(new Event("change"));
}

function setRadio(name, value) {
  for (const input of $$(`input[name=${name}]`)) {
    input.checked = input.value === value;
    if (input.checked) input.dispatchEvent(new Event("change"));
  }
}

function applySettings(s) {
  for (const [id, value] of [["#year-start", s.year_start], ["#year-end", s.year_end]]) {
    if (value !== null && value !== undefined && $(id)) {
      $(id).value = value;
      $(id).dispatchEvent(new Event("input"));
    }
  }
  setChecked("#noise-in-abstract", s.noise_in_abstract);
  setChecked("#strict", s.strict);
  for (const box of $$("#regions input")) box.checked = (s.regions || []).includes(box.value);
  setChecked("#exclude-reviews", s.exclude_reviews);
  setChecked("#exclude-duplicates", s.exclude_duplicates);
  setChecked("#exclude-nations", s.exclude_nations);
  widgets.nations.values = (s.nations || []).slice();
  widgets.nations.renderTags();
  setChecked("#exclude-universities", s.exclude_universities);
  setRadio("uni-mode", s.university_mode || "list");
  widgets.universities.values = (s.universities || []).slice();
  widgets.universities.renderTags();
  setChecked("#exclude-places", s.exclude_places);
  setRadio("geo-mode", s.place_mode || "list");
  widgets.places.values = (s.places || []).slice();
  widgets.places.renderTags();
  setChecked("#check-affiliations", s.check_affiliations);
  widgets.custom.values = String(s.custom_keywords || "").split(";").map((t) => t.trim()).filter(Boolean);
  widgets.custom.renderTags();
  editors.retain.set(renameLegacy(s.retain_rules));
  editors.noise.set(renameLegacy(s.noise_rules));
  onSettingChanged();
}

function wireResearchTools() {
  $("#preview-sort").addEventListener("change", (event) => {
    state.preview.sort = event.target.value;
    state.preview.page = 1;
    loadRecords();
  });
  $("#preview-decision").addEventListener("change", (event) => {
    state.preview.decision = event.target.value;
    state.preview.page = 1;
    loadRecords();
  });
  let doctypeTimer;
  $("#preview-doctype").addEventListener("input", (event) => {
    clearTimeout(doctypeTimer);
    doctypeTimer = setTimeout(() => {
      state.preview.doctype = event.target.value.trim();
      state.preview.page = 1;
      loadRecords();
    }, 250);
  });
  $("#export-ris").addEventListener("click", () => downloadRefs("ris"));
  $("#export-bib").addEventListener("click", () => downloadRefs("bib"));
  $("#export-trail").addEventListener("click", downloadTrail);
  $("#preview-lang").addEventListener("change", (event) => {
    state.preview.lang = event.target.value;
    state.preview.page = 1;
    loadRecords();
  });
  $("#translate-all").addEventListener("click", translateAll);
  $("#add-req").addEventListener("click", () => $("#file-req-add").click());
  $("#file-req-add").addEventListener("change", (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length) uploadFiles("requirements", files, true);
  });
  $("#add-data").addEventListener("click", () => $("#file-add").click());
  $("#file-add").addEventListener("change", (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length) uploadFiles("dataset", files, true);
  });
  $("#save-settings").addEventListener("click", saveSettingsFile);
  $("#load-settings").addEventListener("click", () => $("#file-settings").click());
  $("#file-settings").addEventListener("change", loadSettingsFile);
  $("#similar-close").addEventListener("click", () => { $("#similar-card").hidden = true; });
}

function renderPager(data) {
  const pager = $("#pager");
  const first = data.total ? (data.page - 1) * data.size + 1 : 0;
  const last = Math.min(data.page * data.size, data.total);
  pager.replaceChildren(
    h("span", { text: data.total ? `${fmt(first)} to ${fmt(last)} of ${fmt(data.total)}` : "" }),
    h("div", { class: "pager-buttons" },
      h("button", { type: "button", class: "btn", text: "Previous", disabled: data.page <= 1, onclick: () => { state.preview.page -= 1; loadRecords(); } }),
      h("button", { type: "button", class: "btn", text: "Next", disabled: data.page >= data.pages, onclick: () => { state.preview.page += 1; loadRecords(); } }))
  );
}

/* Download -------------------------------------------------------------------- */

async function downloadWorkbook() {
  const button = $("#download");
  button.classList.add("is-busy");
  try {
    const response = await api(`/api/export?session=${state.session}`);
    const blob = await response.blob();
    const disposition = response.headers.get("content-disposition") || "";
    const match = disposition.match(/filename="([^"]+)"/);
    const link = h("a", { href: URL.createObjectURL(blob), download: match ? match[1] : "screening_audit.xlsx" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    refreshHistory();
  } catch (error) {
    toast(error.message);
  } finally {
    button.classList.remove("is-busy");
  }
}

/* History ---------------------------------------------------------------------- */

const sizeLabel = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function whenLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || "";
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}

async function showMethods() {
  let data;
  try {
    data = await apiJson(`/api/methods?session=${encodeURIComponent(state.session)}`);
  } catch (error) {
    toast(error.message);
    return;
  }
  $("#methods-text").value = data.text;
  $("#methods-backdrop").hidden = false;
  $("#methods-dialog").show();
  $("#methods-text").scrollTop = 0;
  $("#methods-copy").focus();
}

async function copyMethods() {
  const text = $("#methods-text").value;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    $("#methods-text").select();
    document.execCommand("copy");
  }
  toast("Copied. Paste it into your methods section.");
}

async function downloadTrail() {
  try {
    const response = await api(`/api/trail?session=${encodeURIComponent(state.session)}`);
    await saveResponse(response, "audit_trail.docx");
  } catch (error) {
    toast(error.message);
  }
}

async function refreshHistory() {
  try {
    const data = await apiJson("/api/history");
    state.history.entries = data.entries;
    state.history.folder = data.folder;
    state.history.bytes = data.bytes;
  } catch {
    return; // history is a convenience; never interrupt screening over it
  }
  const count = $("#history-count");
  count.textContent = String(state.history.entries.length);
  count.hidden = !state.history.entries.length;
  if (!$("#history-panel").hidden) renderHistory();
  // Keep checking while a workbook is still being built in the background.
  clearTimeout(state.history.poll);
  if (state.history.entries.some((e) => !e.has_workbook && !e.workbook_skipped && Date.now() / 1000 - e.created_ts < 900)) {
    state.history.poll = setTimeout(refreshHistory, 2000);
  }
}

function renderHistory() {
  const filter = $("#history-search").value.trim().toLowerCase();
  const all = state.history.entries;
  const entries = filter
    ? all.filter((e) => [...(e.requirements || []), ...(e.datasets || [])].join(" ").toLowerCase().includes(filter))
    : all;
  $("#history-summary").textContent = all.length
    ? `${fmt(all.length)} saved ${all.length === 1 ? "run" : "runs"}, ${sizeLabel(state.history.bytes || 0)} ${WEB ? "in this browser" : "on this computer"}.`
    : WEB ? "Every screening you run is saved in this browser." : "Every screening you run is saved on this computer.";
  $("#history-clear").hidden = !all.length;
  $("#history-search").parentElement.hidden = !all.length;
  $("#history-empty").hidden = Boolean(all.length);
  if (all.length && !entries.length) {
    $("#history-list").replaceChildren(h("li", { class: "history-empty", text: "No runs match that file name." }));
  } else {
    $("#history-list").replaceChildren(...entries.map(historyItem));
  }
  $("#history-folder").textContent = WEB ? KEPT_IN_BROWSER : state.history.folder ? `Saved in ${state.history.folder}` : "";
}

/* Backing up and restoring every run and search ---------------------------------- */

async function backupHistory() {
  try {
    const response = await api("/api/history/backup");
    await saveResponse(response, "screening-portal-backup.zip");
  } catch (error) {
    toast(error.message);
  }
}

async function restoreHistory(file) {
  const form = new FormData();
  form.append("file", file);
  try {
    const added = await apiJson("/api/history/restore", { form });
    const parts = [];
    if (added.runs) parts.push(`${fmt(added.runs)} past ${added.runs === 1 ? "run" : "runs"}`);
    if (added.searches) parts.push(`${fmt(added.searches)} ${added.searches === 1 ? "search" : "searches"}`);
    toast(parts.length ? `Restored ${parts.join(" and ")}.` : "Nothing new in that backup: everything in it is already here.");
  } catch (error) {
    toast(error.message);
  }
  await refreshHistory();
  renderHistory();
  if (window.SearchUI && window.SearchUI.refreshHistory) window.SearchUI.refreshHistory();
}

function wireBackup() {
  const input = $("#restore-file");
  $$("[data-backup]").forEach((button) => button.addEventListener("click", backupHistory));
  $$("[data-restore]").forEach((button) => button.addEventListener("click", () => input.click()));
  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    if (file) restoreHistory(file);
  });
}

/* Wording for the web version: what the app says about folders and this computer. */
function applyWebWording() {
  if (!WEB) return;
  document.body.classList.add("is-web");
  $("#history-summary").textContent = "Every screening you run is saved in this browser.";
  $("#s-history-summary").textContent = "Every search and its log is saved in this browser.";
  $("#pp-lead").textContent = "The portal looks up a free, legal copy of each paper: open-access versions and copies the "
    + "authors posted. It downloads the ones whose sites allow it; many journal sites don't let a web page download "
    + "their PDFs, so for those you get the link: open it, save the PDF and drop it in the box below. For the rest it "
    + "gives you the links to get them through your library, and a citation ready in case one has to be requested.";
  $("#pp-open").hidden = true;
  $("#pp-lead").after(h("p", { class: "hint pp-desktop" },
    "The desktop version downloads more of them by itself, straight into a folder: ",
    h("a", { href: "screening-portal-desktop.zip", download: "" }, "download the desktop version"),
    " (it needs Python; see its README)."));
}

function historyItem(entry) {
  const isCurrent = entry.id === state.history.currentId;
  const decisions = entry.decisions || {};
  const reviewed = (decisions.keep || 0) + (decisions.maybe || 0) + (decisions.reject || 0);
  let workbook;
  if (entry.has_workbook) {
    workbook = h("button", { type: "button", class: "link", text: "Download workbook", onclick: () => downloadHistoryWorkbook(entry) });
  } else if (entry.workbook_skipped) {
    workbook = h("span", { class: "pending", text: "Workbook not built (a newer run replaced it)" });
  } else {
    workbook = h("span", { class: "pending", text: "Building workbook..." });
  }
  return h("li", { class: `history-item${isCurrent ? " is-current" : ""}` },
    h("div", { class: "history-top" },
      h("span", { class: "history-when" }, whenLabel(entry.created), isCurrent ? h("span", { class: "history-tag", text: "Current" }) : null),
      entry.workbook_bytes ? h("span", { class: "hint", text: sizeLabel(entry.workbook_bytes) }) : null),
    h("p", { class: "history-files" },
      h("b", { text: "Data: " }), (entry.datasets || []).join(", ") || "Unknown",
      h("br"),
      h("b", { text: "Brief: " }), (entry.requirements || []).join(", ") || "None",
      entry.has_files ? null : h("span", { class: "history-nofiles", text: "Files not saved: this run was made before the app kept files." })),
    h("div", { class: "history-stats" },
      h("span", { text: `${fmt(entry.total)} records` }),
      h("span", { class: "kept", text: `${fmt(entry.retained)} retained` }),
      h("span", { class: "gone", text: `${fmt(entry.excluded)} excluded` }),
      reviewed ? h("span", { text: `Keep ${fmt(decisions.keep || 0)}, Maybe ${fmt(decisions.maybe || 0)}, Reject ${fmt(decisions.reject || 0)}` }) : null),
    h("div", { class: "history-actions" },
      entry.has_files ? h("button", { type: "button", class: "link", text: "Open this run", onclick: () => openHistoryRun(entry) }) : null,
      workbook,
      h("button", { type: "button", class: "link", text: "Audit trail", onclick: () => downloadHistoryTrail(entry) }),
      entry.has_files ? null : h("button", { type: "button", class: "link", text: "Reuse these settings", onclick: () => reuseHistorySettings(entry) }),
      h("button", { type: "button", class: "link danger", text: "Delete", "aria-label": `Delete the run from ${whenLabel(entry.created)}`, onclick: () => deleteHistoryEntry(entry) })));
}

async function downloadHistoryWorkbook(entry) {
  try {
    const response = await api(`/api/history/${entry.id}/workbook`);
    await saveResponse(response, "screening_audit.xlsx");
  } catch (error) {
    toast(error.message);
  }
}

async function downloadHistoryTrail(entry) {
  try {
    const response = await api(`/api/history/${entry.id}/trail`);
    await saveResponse(response, "audit_trail.docx");
  } catch (error) {
    toast(error.message);
  }
}

async function openHistoryRun(entry) {
  // Bring the run back with its own files, column choices, settings, decisions and AI step, then run it again.
  closeHistory();
  toast("Opening this run with its files...");
  try {
    const data = await apiJson(`/api/history/${entry.id}/open`, { json: { session: state.session } });
    if (data.requirements) applyRequirements(data.requirements);
    applyDataset(data.dataset);
    await analyze();
    applySettings(data.settings);
    state.reopenAi = data.ai;
    await runAudit();
    toast(`Opened the run from ${whenLabel(entry.created)}, with ${fmt(data.decisions)} decisions${data.ai.replies ? ` and ${fmt(data.ai.replies)} AI verdicts` : ""}.`);
  } catch (error) {
    toast(error.message);
  }
}

function setRadioValue(name, value) {
  for (const input of $$(`input[name=${name}]`)) input.checked = input.value === value;
}

async function restorePilot(ai) {
  // After opening a past run, put the AI step back as it was.
  if (!ai || !(ai.examples || []).length) return;
  if (ai.criteria) $("#pilot-criteria").value = ai.criteria;
  if (ai.brief_mode === "full") setRadioValue("brief-version", "full");
  if (ai.brief_edited && ai.brief) {
    await loadPilotBrief();
    $("#pilot-brief").value = ai.brief;
    pilotBrief.edited = true;
    describeBrief();
  }
  $("#pilot-score").checked = Boolean(ai.ask_score);
  $("#pilot-all").checked = !ai.batch_size;
  $("#pilot-size").disabled = !ai.batch_size;
  if (ai.batch_size) $("#pilot-size").value = ai.batch_size;
  $("#pilot-no-limit").checked = ai.top === 0;
  $("#pilot-top").disabled = ai.top === 0;
  if (ai.top) $("#pilot-top").value = ai.top;
  await makePilotPrompt({ restore: true });
  if (ai.replies) await loadPilotResults();
}

async function reuseHistorySettings(entry) {
  try {
    const data = await apiJson(`/api/history/${entry.id}/settings`);
    applySettings(data.settings);
    closeHistory();
    const files = (data.datasets || []).join(", ");
    toast(state.dataset
      ? "Settings loaded. Run the screening to apply them."
      : `Settings loaded. This run was saved before the app kept files, so upload ${files || "your records"} once more and run the screening. Runs from now on can be reopened with their files.`);
  } catch (error) {
    toast(error.message);
  }
}

async function deleteHistoryEntry(entry) {
  try {
    await api(`/api/history/${entry.id}`, { method: "DELETE" });
  } catch (error) {
    toast(error.message);
  }
  if (entry.id === state.history.currentId) state.history.currentId = "";
  await refreshHistory();
  renderHistory();
}

let clearTimer;
async function clearHistory() {
  const button = $("#history-clear");
  if (!button.classList.contains("is-armed")) {
    // Two clicks, so one stray click cannot wipe every saved run.
    button.classList.add("is-armed");
    button.textContent = `Delete all ${fmt(state.history.entries.length)}?`;
    clearTimeout(clearTimer);
    clearTimer = setTimeout(disarmClear, 4000);
    return;
  }
  disarmClear();
  try {
    await api("/api/history", { method: "DELETE" });
    state.history.currentId = "";
  } catch (error) {
    toast(error.message);
  }
  await refreshHistory();
  renderHistory();
}

function disarmClear() {
  clearTimeout(clearTimer);
  const button = $("#history-clear");
  button.classList.remove("is-armed");
  button.textContent = "Clear all";
}

let historyReturnFocus = null;
function openHistory() {
  if (document.body.dataset.mode === "search" && window.SearchUI) {
    window.SearchUI.openHistory();
    return;
  }
  historyReturnFocus = document.activeElement;
  $("#history-panel").hidden = false;
  $("#history-backdrop").hidden = false;
  document.body.classList.add("drawer-open");
  renderHistory();
  refreshHistory();
  $("#history-close").focus();
}

function closeHistory() {
  if ($("#history-panel").hidden) return;
  $("#history-panel").hidden = true;
  $("#history-backdrop").hidden = true;
  document.body.classList.remove("drawer-open");
  disarmClear();
  if (historyReturnFocus && historyReturnFocus.focus) historyReturnFocus.focus();
}

function wireHistory() {
  $("#history-open").addEventListener("click", openHistory);
  $("#history-close").addEventListener("click", closeHistory);
  $("#history-backdrop").addEventListener("click", closeHistory);
  $("#history-clear").addEventListener("click", clearHistory);
  wireBackup();
  $("#history-search").addEventListener("input", renderHistory);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeHistory();
      if (window.SearchUI) window.SearchUI.closeHistory();
    }
  });
  refreshHistory();
}

/* Start up --------------------------------------------------------------------- */

function wireReveal() {
  $$("input[data-reveal]").forEach((box) => {
    const body = $(`#${box.dataset.reveal}`);
    const apply = () => { body.hidden = !box.checked; };
    box.addEventListener("change", apply);
    apply();
  });
}

/* Steps: one at a time ---------------------------------------------------------- */

const STEPS = ["step-files", "step-limits", "step-rules", "step-results", "step-ai", "step-papers"];
const STEP_NAMES = { "step-files": "Upload", "step-limits": "Filters", "step-rules": "Topics", "step-results": "Results", "step-ai": "AI check", "step-papers": "Papers" };
state.step = "step-files";
state.openTopics = new Set();  // topic cards opened in "Where these words came from"

function stepAvailable(id) {
  // Results and the AI check only exist after a screening has run.
  return !$(`#${id}`).hidden;
}

/* Dropdowns fold away a minute after you leave their page ----------------------------- */

const FOLD_AFTER_MS = 60 * 1000;
const folding = { current: "", timers: new Map() };

function notePage(id) {
  // Called whenever the visible page changes (either tab). The page left gets a timer; coming back cancels it.
  if (!id || id === folding.current) return;
  const left = folding.current;
  if (left) {
    clearTimeout(folding.timers.get(left));
    folding.timers.set(left, setTimeout(() => {
      folding.timers.delete(left);
      if (folding.current !== left) foldSection(document.getElementById(left));
    }, FOLD_AFTER_MS));
  }
  clearTimeout(folding.timers.get(id));
  folding.timers.delete(id);
  folding.current = id;
}

function foldSection(root) {
  if (!root) return;
  root.querySelectorAll("details[open]").forEach((d) => { d.open = false; });
  // Lists opened by a button (Papers, Why and papers, topic cards, rows) close through their own button.
  root.querySelectorAll('button[aria-expanded="true"]').forEach((button) => button.click());
}
window.notePage = notePage;

function goStep(id, { scroll = true } = {}) {
  if (!stepAvailable(id)) {
    toast("Run the screening first. Results appear after step 3.");
    return;
  }
  state.step = id;
  for (const step of STEPS) $(`#${step}`).classList.toggle("is-current", step === id);
  if (scroll) window.scrollTo({ top: 0, behavior: "auto" });
  if (id === "step-results") Object.values(charts).forEach((chart) => chart.resize());
  if (id === "step-papers" && window.PapersUI) window.PapersUI.enter();
  else if (window.PapersUI) window.PapersUI.leave();
  if (location.hash !== `#${id}` && document.body.dataset.mode !== "search") history.replaceState(null, "", `#${id}`);
  if (document.body.dataset.mode !== "search") notePage(id);
  updateActionBar();
}

function updateFooter() {
  const index = STEPS.indexOf(state.step);
  const back = $("#back");
  const next = $("#next");
  const run = $("#run");
  back.hidden = index === 0;
  back.textContent = index > 0 ? `Back` : "";

  // Step 3 runs the screening; the steps before it lead there, the ones after it follow the results.
  const following = STEPS[index + 1];
  const onRules = state.step === "step-rules";
  next.hidden = onRules || !following || !stepAvailable(following);
  next.textContent = following ? `Next: ${STEP_NAMES[following]}` : "Next";
  next.disabled = state.step === "step-files" && !state.dataset;

  const beforeResults = index <= STEPS.indexOf("step-rules");
  run.hidden = !(onRules || (beforeResults && state.lastRun));
  run.classList.toggle("btn--gold", onRules);
  run.classList.toggle("btn--primary", false);

  $$("#screen-steps a").forEach((link) => {
    const id = link.dataset.step;
    link.classList.toggle("is-active", id === state.step);
    link.classList.toggle("is-locked", !stepAvailable(id));
    if (id === state.step) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  });

  const moreTopics = $("#more-topics");
  if (moreTopics) moreTopics.hidden = $("#factors-card").hidden && $("#evidence-card").hidden;
}

function wireStepNav() {
  $$("#screen-steps a").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    goStep(link.dataset.step);
  }));
  $("#brand").addEventListener("click", (event) => {
    event.preventDefault();
    if (document.body.dataset.mode === "search") window.SearchUI.go("s-brief");
    else goStep("step-files");
  });
  $("#back").addEventListener("click", () => goStep(STEPS[Math.max(0, STEPS.indexOf(state.step) - 1)]));
  $("#next").addEventListener("click", () => {
    const following = STEPS[STEPS.indexOf(state.step) + 1];
    if (following) goStep(following);
  });
  // The export menu closes after a choice or a click elsewhere.
  const menu = $(".menu");
  menu.addEventListener("click", (event) => { if (event.target.closest(".menu-item")) menu.open = false; });
  document.addEventListener("click", (event) => { if (menu.open && !menu.contains(event.target)) menu.open = false; });
  // Charts drawn while folded away have no size until they are shown.
  $("#more-results").addEventListener("toggle", () => Object.values(charts).forEach((chart) => chart.resize()));
  const fromHash = location.hash.slice(1);
  goStep(STEPS.includes(fromHash) && stepAvailable(fromHash) ? fromHash : "step-files", { scroll: false });
}

async function loadSample() {
  const button = $("#load-sample");
  button.disabled = true;
  try {
    const data = await apiJson("/api/load-sample", { json: { session: state.session } });
    applyRequirements(data.requirements);
    applyDataset(data.dataset);
    showError("#err-req", "");
    showError("#err-data", "");
    await analyze();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

/* Motion: parts of a step further down the page rise into place the first time they are scrolled to, and the top
   bar darkens a little once the page scrolls. Nothing moves for people who ask their computer for less motion. */
function wireMotion() {
  addEventListener("scroll", () => document.body.classList.toggle("is-scrolled", scrollY > 8), { passive: true });
  // A step's entrance plays once a visit: after it has played, coming back to the step shows it straight away.
  document.addEventListener("animationend", (event) => {
    if (event.animationName === "step-in" && event.target.classList.contains("step")) event.target.classList.add("was-shown");
  });
  if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const seen = new WeakSet();
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-in");
      watcher.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -4% 0px", threshold: 0 });
  const scan = () => {
    for (const el of $$(".step.is-current > :not(.step-head)")) {
      if (seen.has(el) || el.hidden) continue;
      const box = el.getBoundingClientRect();
      if (!box.height) continue;  // not shown yet; looked at again when it is
      seen.add(el);
      if (box.top < innerHeight * 0.9) continue;  // already on screen: shown as it is
      el.classList.add("rise");
      watcher.observe(el);
    }
  };
  let timer = null;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 150); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
  scan();
}

async function init() {
  const [meta, session] = await Promise.all([
    apiJson("/api/meta"),
    apiJson("/api/session", { method: "POST" }),
  ]);
  state.meta = meta;
  state.session = session.session;
  applyWebWording();

  editors.retain = new RuleEditor("retain");
  editors.noise = new RuleEditor("noise");

  widgets.custom = new TagSelect($("#custom-keywords"), {
    placeholder: "Type a keyword", allowCustom: true, inputId: "custom-keywords-input", onChange: onSettingChanged,
  });
  widgets.nations = new TagSelect($("#nations"), { placeholder: "Search 197 nations", label: "Nations to exclude", onChange: onSettingChanged });
  widgets.universities = new TagSelect($("#universities"), { placeholder: "Search or type a university", allowCustom: true, label: "Universities to exclude", onChange: onSettingChanged });
  widgets.places = new TagSelect($("#places"), { placeholder: "Search or type a place", allowCustom: true, label: "Places to exclude", onChange: onSettingChanged });
  const entityList = (kind) => () => {
    const entities = (state.dataset && state.dataset.entities) || {};
    if (kind === "nations") return Object.entries(entities.nations || {}).map(([name, count]) => ({ name, count }));
    return entities[kind] || [];
  };
  pickers.nations = new FoundPicker($("#nations-found"), { widget: widgets.nations, singular: "nation", plural: "nations", getItems: entityList("nations") });
  pickers.universities = new FoundPicker($("#uni-found"), { widget: widgets.universities, singular: "university", plural: "universities", getItems: entityList("universities") });
  pickers.places = new FoundPicker($("#places-found"), { widget: widgets.places, singular: "place", plural: "places", getItems: entityList("places") });
  renderEntityOptions();

  const groupSelect = $("#nation-group");
  for (const region of Object.keys(meta.country_groups)) {
    groupSelect.append(h("option", { value: region, text: `${region} (${meta.country_groups[region].length})` }));
  }
  groupSelect.addEventListener("change", () => {
    if (!groupSelect.value) return;
    widgets.nations.addMany(meta.country_groups[groupSelect.value]);
    groupSelect.value = "";
  });

  $("#regions").append(...meta.regions.map((region) =>
    h("label", { class: "chip" },
      h("input", { type: "checkbox", value: region, onchange: onSettingChanged }),
      h("span", { text: region }))
  ));

  wireDropCard("#drop-req", "#file-req", "requirements");
  wireDropCard("#drop-data", "#file-data", "dataset");
  wireResearchTools();
  wireHistory();
  wirePilot();
  setTimeout(() => window.PortalTour && window.PortalTour.offer(), 1200);
  wireMotion();
  wireReveal();
  wireStepNav();
  renderYearControls(false);

  $("#load-sample").addEventListener("click", loadSample);
  $("#run").addEventListener("click", runAudit);
  $("#download").addEventListener("click", downloadWorkbook);
  $("#export-methods").addEventListener("click", (event) => {
    event.currentTarget.closest("details").open = false;
    showMethods();
  });
  $("#methods-copy").addEventListener("click", copyMethods);
  const closeMethods = () => { $("#methods-dialog").close(); $("#methods-backdrop").hidden = true; };
  $("#methods-close").addEventListener("click", closeMethods);
  $("#methods-backdrop").addEventListener("click", closeMethods);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && $("#methods-dialog").open) closeMethods(); });

  $("#year-reset").addEventListener("click", () => {
    if (!state.yearBounds) return;
    $("#year-start").value = state.yearBounds.first;
    $("#year-end").value = state.yearBounds.last;
    onSettingChanged();
  });

  for (const selector of ["#year-start", "#year-end"]) $(selector).addEventListener("input", onSettingChanged);
  for (const selector of ["#strict", "#exclude-reviews", "#exclude-duplicates", "#exclude-nations", "#exclude-universities", "#exclude-places", "#check-affiliations"]) {
    $(selector).addEventListener("change", onSettingChanged);
  }
  $("#exclude-reviews").addEventListener("change", () => { $("#reviews-hint").hidden = true; });
  $("#noise-in-abstract").addEventListener("change", () => { refreshImpact(); updateActionBar(); });
  $$("input[name=uni-mode]").forEach((input) => input.addEventListener("change", () => {
    $("#universities").hidden = input.value === "any" && input.checked;
    $("#uni-found").classList.toggle("is-off", input.value === "any" && input.checked);
    onSettingChanged();
  }));
  $$("input[name=geo-mode]").forEach((input) => input.addEventListener("change", () => {
    $("#places").hidden = input.value === "any" && input.checked;
    $("#places-found").classList.toggle("is-off", input.value === "any" && input.checked);
    onSettingChanged();
  }));

  $$("input[name=evidence-view]").forEach((input) => input.addEventListener("change", () => {
    state.evidenceView = input.value;
    renderEvidence();
  }));

  $$("input[name=tab]").forEach((input) => input.addEventListener("change", () => {
    state.preview = { ...state.preview, tab: input.value, page: 1, q: $("#preview-search").value.trim(), filter: "" };
    loadRecords();
  }));
  let searchTimer;
  $("#preview-search").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.preview.q = event.target.value.trim();
      state.preview.page = 1;
      loadRecords();
    }, 250);
  });
  wireRecordKeys();
  wireRulesJump();
  $("#check-show").addEventListener("click", () => showStage(CHECK_FILTER));
  $("#preview-filter").addEventListener("change", (event) => {
    state.preview.filter = event.target.value;
    state.preview.page = 1;
    loadRecords();
  });
  updateActionBar();
}

window.appReady = init().catch((error) => toast(error.message));

// Screen the retained papers with the user's own AI --------------------------------------

const PILOT_DEFAULT_CRITERIA = [
  "Keep if the paper's main focus is the topic of the brief.",
  "Maybe if it is related to the topic but the abstract does not make the focus clear.",
  "Reject if the topic is only mentioned in passing, or the paper is about something else.",
].join("\n");

// The brief that goes into the prompt: a short project summary by default, or the full text. Edits are kept until
// the person picks a version again or uploads a different brief.
const pilotBrief = { versions: null, edited: false, source: "" };

async function loadPilotBrief() {
  try {
    const data = await apiJson(`/api/pilot/brief?session=${encodeURIComponent(state.session)}`);
    const source = data.full;
    if (pilotBrief.source !== source) pilotBrief.edited = false;
    pilotBrief.versions = data;
    pilotBrief.source = source;
    if (!pilotBrief.edited) showBriefVersion($("input[name=brief-version]:checked").value);
  } catch (error) {
    $("#brief-note").textContent = error.message;
  }
}

function showBriefVersion(which) {
  const data = pilotBrief.versions;
  if (!data) return;
  $("#pilot-brief").value = which === "full" ? data.full : data.short;
  pilotBrief.edited = false;
  describeBrief();
}

function describeBrief() {
  const data = pilotBrief.versions;
  const note = $("#brief-note");
  const length = $("#pilot-brief").value.trim().length;
  if (!data || !data.full) {
    note.textContent = "No brief was uploaded. Type a few lines about your review here, or add a brief in step 1.";
    return;
  }
  if (pilotBrief.edited) {
    note.textContent = `Your edited version, ${fmt(length)} characters. This is what goes into the prompt.`;
    return;
  }
  if ($("input[name=brief-version]:checked").value === "full") {
    note.textContent = `The whole brief, ${fmt(length)} characters, including any budget, CVs and references. The summary usually works better.`;
    return;
  }
  note.textContent = data.short
    ? "A short summary of your brief: its title, the sentences that best say what the project will do, and its key topics. " +
      "Names, years, budgets, CVs and references are left out. Edit anything before you make the prompt."
    : "No summary could be made from your brief. Type a few lines about the project here, or use the full brief.";
}

function showPilot() {
  loadPilotBrief();
  $("#pilot-card").hidden = false;
  $("#step-ai").hidden = false;
  $("#step-papers").hidden = false;
  $("#pilot-out").hidden = true;
  $("#pilot-result").hidden = true;
  pilotError("");
  $("#pilot-prompt").replaceChildren();
  $("#pilot-reply").value = "";
  $("#pilot-file").value = "";
  state.pilot = null;
}

function pilotError(message) {
  const node = $("#pilot-error");
  node.textContent = message;
  node.hidden = !message;
  if (message && $("#pilot-out").hidden) toast(message);
}

function briefMode() {
  return pilotBrief.edited ? "edited" : $("input[name=brief-version]:checked").value;
}

function pilotTop() {
  if ($("#pilot-no-limit").checked) return 0;
  const top = Math.max(1, Math.floor(Number($("#pilot-top").value) || 50));
  $("#pilot-top").value = top;
  return top;
}

async function makePilotPrompt({ restore = false } = {}) {
  const button = $("#pilot-make");
  button.classList.add("is-busy");
  pilotError("");
  try {
    const allInOne = $("#pilot-all").checked;
    const size = Math.max(1, Math.floor(Number($("#pilot-size").value) || 100));
    $("#pilot-size").value = size;
    const data = await apiJson("/api/pilot/pattern", {
      json: { session: state.session, criteria: $("#pilot-criteria").value.trim(), batch_size: allInOne ? 0 : size, brief: $("#pilot-brief").value, brief_mode: briefMode(), top: pilotTop(), ask_score: $("#pilot-score").checked, restore },
    });
    state.pilot = data;
    renderPromptView(data.prompt_lines);
    const rejectedNote = data.rejected ? ` · ${fmt(data.rejected)} you marked Reject left out` : "";
    $("#pilot-picked").textContent = `${data.examples.length} Keep ${data.examples.length === 1 ? "paper is the example" : "papers are the examples"} in this prompt · ${fmt(data.retained)} retained papers in ${data.batches.length} file${data.batches.length === 1 ? "" : "s"}${rejectedNote}`;
    $("#pilot-picked-list").replaceChildren(...data.examples.map((paper) =>
      h("li", {}, h("span", { class: "pilot-item" }, h("span", {}, h("span", { text: paper.title }), h("small", { text: `Row ${paper.id}` })))),
    ));
    renderBatches(data.batches);
    $("#pilot-out").hidden = false;
    if (!restore) $("#pilot-out").scrollIntoView({ block: "nearest", behavior: "smooth" });
  } catch (error) {
    pilotError(error.message);
  } finally {
    button.classList.remove("is-busy");
  }
}

function renderBatches(batches) {
  const body = $("#pilot-batches tbody");
  const select = $("#pilot-batch");
  const chosen = select.value;
  const progress = (answered, size) => h("div", { class: `ai-progress${answered >= size ? " is-done" : ""}` },
    h("span", { class: "ai-bar" }, h("span", { style: `width:${size ? Math.min(100, Math.round((answered / size) * 100)) : 0}%` })),
    h("span", { class: "ai-progress-text", text: answered ? (answered >= size ? `All ${size}` : `${answered} of ${size}`) : "None yet" }));
  const replyTo = (number) => {
    select.value = String(number);
    $("#pilot-reply").focus();
    $("#pilot-reply").scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const actions = (number, label) => h("td", { class: "ai-file-actions" },
    h("button", { type: "button", class: "btn btn--small", text: label, onclick: () => downloadBatch(number) }),
    h("button", { type: "button", class: "btn btn--small btn--ghost", text: "Add its reply", onclick: () => replyTo(number) }));
  const rows = batches.map((batch) => h("tr", {},
    h("td", { class: "ai-file-name", text: `File ${batch.number}` }),
    h("td", {}, h("span", { text: `${batch.size} papers` }), h("small", { class: "ai-rows", text: `rows ${batch.first}–${batch.last}` })),
    h("td", {}, progress(batch.answered, batch.size)),
    actions(batch.number, "Download"),
  ));
  const options = batches.map((batch) => h("option", { value: String(batch.number), text: `File ${batch.number}` }));
  if (batches.length > 1) {
    // For AIs that can take every paper at once: one file with all of them, and one reply that fills every file.
    const size = batches.reduce((n, b) => n + b.size, 0);
    const answered = batches.reduce((n, b) => n + b.answered, 0);
    rows.push(h("tr", { class: "is-all" },
      h("td", { class: "ai-file-name", text: "All in one" }),
      h("td", {}, h("span", { text: `${size} papers` }), h("small", { class: "ai-rows", text: "for an AI that takes a large file" })),
      h("td", {}, progress(answered, size)),
      actions(0, "Download all")));
    options.push(h("option", { value: "0", text: "All files (one reply covering every file)" }));
  }
  body.replaceChildren(...rows);
  select.replaceChildren(...options);
  if (chosen && options.some((o) => o.value === chosen)) select.value = chosen;
}

function renderPromptView(lines) {
  // Template text in bold, the user's own content in normal weight. The box is editable; copying uses its plain text.
  const view = $("#pilot-prompt");
  view.replaceChildren(...lines.map((pieces) => h("div", { class: "prompt-line" },
    ...(pieces.length ? pieces.map((p) => (p.template ? h("strong", { text: p.text }) : h("span", { text: p.text }))) : [h("br")]),
  )));
  markPromptEdited(false);
}

function promptText() {
  // innerText keeps the line breaks the person sees, including their own edits.
  return $("#pilot-prompt").innerText.replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

function markPromptEdited(edited) {
  $("#pilot-reset").disabled = !edited;
  $("#pilot-edited").textContent = edited ? "Edited. Copy prompt uses your version." : "";
}

function resetPilotPrompt() {
  if (state.pilot) renderPromptView(state.pilot.prompt_lines);
}

async function copyPilotPrompt() {
  if (!state.pilot) return;
  const text = promptText();
  try {
    await navigator.clipboard.writeText(text);
    toast("Prompt copied.");
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("#pilot-prompt"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    toast("Press Ctrl+C or Cmd+C to copy the prompt.");
  }
}

async function downloadBatch(number) {
  try {
    const response = await api(`/api/pilot/batch?session=${state.session}&batch=${number}`);
    await saveResponse(response, `retained_batch_${number || "all"}.xlsx`);
  } catch (error) {
    pilotError(error.message);
  }
}

async function addPilotReply() {
  const file = $("#pilot-file").files[0];
  const typed = $("#pilot-reply").value.trim();
  if (!file && !typed) return pilotError("Paste the AI's reply or choose a CSV file first.");
  const batch = $("#pilot-batch").value;
  const form = new FormData();
  form.append("session", state.session);
  form.append("batch", batch);
  form.append("file", file || new Blob([typed], { type: "text/csv" }), file ? file.name : "reply.csv");
  pilotError("");
  const button = $("#pilot-add");
  button.classList.add("is-busy");
  try {
    const data = await apiJson("/api/pilot/reply", { form });
    $("#pilot-reply").value = "";
    $("#pilot-file").value = "";
    if (state.pilot) {
      // Refresh every file's count, since an All files reply fills several at once.
      const fresh = await apiJson("/api/pilot/pattern", {
        json: { session: state.session, criteria: $("#pilot-criteria").value.trim(), batch_size: state.pilot.batch_size, brief: $("#pilot-brief").value, brief_mode: briefMode(), top: pilotTop(), ask_score: $("#pilot-score").checked, restore: true },
      }).catch(() => null);
      if (fresh) state.pilot.batches = fresh.batches;
      renderBatches(state.pilot.batches);
    }
    const where = data.batch === 0 ? "All files" : `File ${data.batch}`;
    const parts = [`${where}: ${data.answered} verdicts so far.`];
    if (data.missing) parts.push(`${data.missing} ${data.missing === 1 ? "paper has" : "papers have"} no verdict yet. Ask the AI to continue, then add that reply to ${data.batch === 0 ? "All files" : `file ${data.batch}`}.`);
    if (data.unknown_ids.length) parts.push(`The reply also had ${data.unknown_ids.length} ${data.unknown_ids.length === 1 ? "id" : "ids"} that ${data.unknown_ids.length === 1 ? "is" : "are"} not in ${data.batch === 0 ? "your retained papers" : "this file"}, so ${data.unknown_ids.length === 1 ? "it was" : "they were"} ignored.`);
    toast(parts[0]);
    await loadPilotResults(parts.slice(1).join(" "));
  } catch (error) {
    pilotError(error.message);
  } finally {
    button.classList.remove("is-busy");
  }
}

async function loadPilotResults(note = "") {
  let data;
  try {
    data = await apiJson(`/api/pilot/results?session=${state.session}&top=${pilotTop()}`);
  } catch (error) {
    return pilotError(error.message);
  }
  const t = data.totals;
  const total = t.keep + t.maybe + t.reject + t.unclear;
  const parts = [`The AI has judged ${total} papers: ${t.keep} keep, ${t.maybe} maybe, ${t.reject} reject${t.unclear ? `, ${t.unclear} unclear` : ""}.`];
  if (data.examples.judged) parts.push(`It kept ${data.examples.kept} of your ${data.examples.judged} example papers.`);
  if (note) parts.push(note);
  $("#pilot-summary").textContent = parts.join(" ");

  const note2 = [];
  const scored = data.relevant && data.scored === data.relevant;
  if (data.top && data.left_out) {
    note2.push(`Showing the top ${fmt(data.rows.length)} of the ${fmt(data.relevant)} papers the AI marked keep or maybe${scored && data.cutoff !== null ? `, with a match score of ${data.cutoff} or more` : ""}. ${fmt(data.left_out)} relevant ${data.left_out === 1 ? "paper is" : "papers are"} below the cut.`);
  } else {
    note2.push(`All ${fmt(data.relevant)} papers the AI marked keep or maybe, best first.`);
  }
  if (data.relevant && !scored) {
    note2.push(data.scored
      ? `${fmt(data.relevant - data.scored)} of them have no AI match score, so they rank after the scored ones by verdict and the app's own score.`
      : "Ranked by the AI's verdict (keep before maybe), then by the app's own match score. For a finer ranking, tick \"Also ask the AI for a match score\" above and make the prompt again.");
  }
  $("#pilot-top-note").textContent = note2.join(" ");
  const body = $("#pilot-table tbody");
  body.replaceChildren(...data.rows.map((row) => h("tr", {},
    h("td", { class: "num ai-rank", text: String(row.rank) }),
    h("td", { class: "num ai-row", text: String(row.id) }),
    h("td", { class: "ai-title", text: row.title }),
    h("td", { class: "num", text: row.score === null || row.score === undefined ? "–" : String(row.score) }),
    h("td", {}, h("span", { class: `ai-verdict ai-verdict--${row.verdict}`, text: row.verdict })),
    h("td", { class: "ai-reason", text: row.reason }),
    h("td", {}, row.your ? h("span", { class: `paper-mark paper-mark--${row.your}`, text: DECISION_TEXT[row.your] || row.your }) : h("span", { class: "ai-none", text: "–" })),
  )));
  if (!data.rows.length) body.append(h("tr", {}, h("td", { colspan: "7", text: "The AI has not marked any papers keep or maybe yet." })));
  $("#pilot-result").hidden = false;
}

async function downloadPilotResults(recommended = false) {
  try {
    const response = await api(`/api/pilot/results.csv?session=${state.session}&recommended=${recommended}`);
    await saveResponse(response, recommended ? "ai_recommendations.csv" : "ai_verdicts.csv");
  } catch (error) {
    pilotError(error.message);
  }
}

function wirePilot() {
  $("#pilot-criteria").value = PILOT_DEFAULT_CRITERIA;
  $$("input[name=brief-version]").forEach((radio) => radio.addEventListener("change", () => showBriefVersion(radio.value)));
  $("#pilot-brief").addEventListener("input", () => { pilotBrief.edited = true; describeBrief(); });
  $("#pilot-make").addEventListener("click", makePilotPrompt);
  $("#pilot-all").addEventListener("change", () => { $("#pilot-size").disabled = $("#pilot-all").checked; });
  $("#pilot-copy").addEventListener("click", copyPilotPrompt);
  $("#pilot-reset").addEventListener("click", resetPilotPrompt);
  $("#pilot-prompt").addEventListener("input", () => markPromptEdited(true));
  $("#pilot-prompt").addEventListener("paste", (event) => {
    // Paste as plain text so formatting from other sites does not come along.
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  });
  $("#pilot-add").addEventListener("click", addPilotReply);
  $("#pilot-file").addEventListener("change", addPilotReply);
  $("#pilot-results-csv").addEventListener("click", () => downloadPilotResults(false));
  $("#pilot-rec-csv").addEventListener("click", () => downloadPilotResults(true));
  $("#pilot-trail").addEventListener("click", downloadTrail);
  let topTimer;
  const topChanged = () => {
    $("#pilot-top").disabled = $("#pilot-no-limit").checked;
    clearTimeout(topTimer);
    topTimer = setTimeout(() => loadPilotResults(), 300);
  };
  $("#pilot-top").addEventListener("input", topChanged);
  $("#pilot-no-limit").addEventListener("change", topChanged);
}
