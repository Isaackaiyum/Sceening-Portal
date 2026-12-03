/* Walkthroughs: a guided, hands-on tour of the Search builder and of Screening, run on the sample files.

   Each step highlights one part of the page and explains it. On "do this" steps the person clicks the real button
   (or "Do it for me"), and the tour waits until the app has done it before going on. Start one any time from the
   Walkthrough button in the top bar; the first visit offers it once. */
(function () {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const visible = (el) => Boolean(el && !el.closest("[hidden]") && el.getClientRects().length);
  const current = (id) => { const el = document.getElementById(id); return Boolean(el && el.classList.contains("is-current")); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const remember = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window */ } },
  };

  /* The two tours ------------------------------------------------------------------------------------------ */

  const screeningSteps = () => [
    {
      title: "Screening walkthrough",
      text: "You'll screen a real set of sample papers, start to finish, in about four minutes. Each step shows one part "
        + "of the page; on the steps marked “Your turn”, click the highlighted button yourself (or let the tour do it). "
        + "The sample files replace whatever is loaded in this tab; your past runs stay in History, and this sample run is "
        + "added there too.",
      start: true,
    },
    {
      target: "#mode-screening", click: true, skip: () => document.body.dataset.mode === "screening",
      title: "Open Screening",
      text: "The portal has two parts. The Search builder makes the database search; Screening sorts the records it found. Click Screening.",
      done: () => document.body.dataset.mode === "screening",
    },
    {
      prepare: () => window.goStep && goStep("step-files"),
      target: "#load-sample", click: true,
      title: "Load the sample files",
      text: "Normally you drop your project brief and your database export here. For the tour, click to load a sample brief and 1,518 sample records.",
      done: () => typeof state !== "undefined" && Boolean(state.dataset && state.requirements),
      wait: "Loading the sample files…",
    },
    {
      target: () => $("#drop-req") && $("#drop-req").closest(".grid-2"),
      title: "Your two files",
      text: "Left: the brief, which tells the portal what the review is about. Right: the records exported from Scopus, Web of Science, EBSCO and others. Several exports can be added together.",
    },
    {
      target: "#next", click: true,
      title: "Next: Filters",
      text: "The bar at the bottom always shows the next step. Click it.",
      done: () => current("step-limits"),
    },
    {
      target: () => $("#year-start") && $("#year-start").closest(".card"),
      title: "Filters",
      text: "The bars show how many papers came out each year; type a range to keep. Below, switches leave out books and reviews, duplicates, and studies of countries you name. The defaults suit most reviews.",
    },
    {
      target: "#next", click: true,
      title: "Next: Topics",
      text: "Click Next again. The portal reads the brief and suggests topics.",
      done: () => current("step-rules") && visible($("#rules-lists")),
    },
    {
      target: "#rules-lists",
      title: "The two topic lists",
      text: "Left: topics to keep, taken from the brief. Right: topics to leave out, found in the records but not in the brief. One topic per line; the number beside each line is how many papers it matches. Edit them like text.",
    },
    {
      target: "#noise-broad", optional: true,
      title: "Words that may be too broad",
      text: "When a leave-out word would also remove papers whose titles are on your topic, the portal says so here, before you run.",
    },
    {
      target: "#side-topics", optional: true,
      title: "More you could leave out",
      text: "Themes the brief never mentions, such as a kind of institution or a method. Nothing here is ticked until you tick it; Papers shows the papers behind each theme.",
    },
    {
      target: "#topic-sources", optional: true,
      title: "Where the words came from",
      text: "Every line of both lists, with where each word came from and the papers it matches. Use it to explain to a supervisor why a word is on a list.",
    },
    {
      target: "#run", click: true,
      title: "Run the screening",
      text: "Click Run screening. Every record is checked against the lists and the filters.",
      done: () => visible($("#records tr.rec-row")),
      wait: "Screening the records…",
    },
    {
      target: ".metrics",
      title: "The results",
      text: "How many records came in, how many were kept and how many were left out. Every one has a reason.",
    },
    {
      target: "#check-note", optional: true,
      title: "Worth a second look",
      text: "Papers that were left out only because a leave-out word is in their abstract, while their titles are on your topic. Check these before you trust the cut.",
    },
    {
      target: () => $("#records tr.rec-row .rec-title"), click: true,
      title: "Open a paper",
      text: "Click a title to open the full record: the reason it was kept or left out, the rule that decided it, and every field from your file.",
      done: () => visible($("#records tr.rec-detail:not([hidden])")),
      auto: () => $("#records tr.rec-row").click(),
    },
    {
      target: () => $("#records tr.rec-row .dec--keep"), click: true,
      title: "Decide",
      text: "Keep, Maybe or Reject. Your decisions go into the Excel workbook and the shortlist. Click Keep.",
      done: () => Boolean($('#records .dec--keep[aria-pressed="true"]')),
    },
    {
      target: ".key-keys", optional: true,
      title: "Faster with the keyboard",
      text: "Click a paper, then use the arrow keys to move, Enter to open, and K, M or R to decide and jump to the next one.",
    },
    {
      target: ".results-actions",
      title: "Downloads",
      text: "Download Excel gives the full workbook with a reason for every record. More downloads has RIS and BibTeX for Zotero or EndNote, the audit trail, and a methods paragraph for your report.",
    },
    {
      target: "#next", click: true,
      title: "Next: AI check",
      text: "Click Next to see the optional AI check.",
      done: () => current("step-ai"),
    },
    {
      target: () => visible($("#pilot-card")) ? $("#pilot-card") : $("#step-ai .step-head"),
      title: "Check with your own AI",
      text: "The portal writes a prompt with your brief and your Keep papers as examples. You paste it into a free AI chat such as Gemini, ChatGPT or Claude, then add its reply here; the AI's picks are ranked for you. Nothing is sent from the portal itself.",
    },
    {
      target: "#next", click: true,
      title: "Next: Papers",
      text: "Click Next for the last step.",
      done: () => current("step-papers"),
    },
    {
      target: () => $("#step-papers .pp-setup"),
      title: "Get the papers",
      text: "The portal looks up a free, legal copy of each paper you keep, downloads the ones it can, and gives links and ready citations for the rest.",
    },
    {
      target: "#history-open",
      title: "History",
      text: "Every screening is saved here with its files and decisions, ready to open again. Back up (ZIP) at the bottom keeps a copy safe or moves it to another computer.",
    },
    {
      title: "That's the whole screening",
      text: "Now try it with your own brief and records: go back to step 1 and drop them in. The walkthrough is in the top bar whenever you want it again.",
      end: true,
    },
  ];

  const searchSteps = () => [
    {
      title: "Search builder walkthrough",
      text: "You'll build a real Boolean search from a sample brief, check what it brought back and make it better, in about three minutes. "
        + "On the steps marked “Your turn”, click the highlighted button yourself (or let the tour do it).",
      start: true,
    },
    {
      target: "#mode-search", click: true, skip: () => document.body.dataset.mode === "search",
      title: "Open the Search builder",
      text: "The first part of the portal makes the search string for the database. Click Search builder.",
      done: () => document.body.dataset.mode === "search",
    },
    {
      prepare: () => window.SearchUI && SearchUI.go("s-brief"),
      target: "#s-drop",
      title: "Start from your brief",
      text: "Drop your project brief here (Word or text), or type a few lines about the review. The portal finds its main ideas.",
    },
    {
      target: () => $("#s-db") && $("#s-db").closest(".card"),
      title: "Pick the database",
      text: "The string is written in this database's own syntax: EBSCO, Scopus, Web of Science, ProQuest or PubMed. The others' versions are shown too.",
    },
    {
      target: "#s-sample", click: true,
      title: "Use the sample brief",
      text: "Click to start from a sample brief.",
      done: () => current("s-build") && $("#s-string").value.trim().length > 0,
      wait: "Writing the search…",
    },
    {
      target: () => $("#s-string") && $("#s-string").closest(".card"),
      title: "Your search string",
      text: "Ready to paste into the database's advanced search: Copy gives it as one line. You can type in the box, or change the brackets below.",
    },
    {
      target: "#s-blocks",
      title: "One bracket per idea",
      text: "Each bracket is one idea from the brief, its words joined by OR. Brackets are joined by AND. Add, remove or move words here and the string updates.",
    },
    {
      target: "#s-next", click: true,
      title: "Log this string",
      text: "Once you've run the string in the database, log it, so every string tried is on record. Click Log this string.",
      done: () => current("s-check"),
    },
    {
      target: () => $("#s-results") && $("#s-results").closest(".card"),
      title: "What the database found",
      text: "Type how many results the database showed, then add the records you exported from it.",
    },
    {
      target: "#s-sample-export", click: true,
      title: "Add the export",
      text: "For the tour, click to use a sample export made for the sample brief.",
      done: () => visible($("#s-analysis")),
      wait: "Reading the records…",
    },
    {
      target: "#s-tiles",
      title: "How clean were the results?",
      text: "How many records look on topic, how many look like noise, and how many are unclear. Click a tile to see its papers.",
    },
    {
      target: () => $("#s-noise"),
      title: "Words that let noise in",
      text: "Words found on the off-topic papers, with how many papers each would remove. Tick the ones to leave out of the next string: try ticking one or two now.",
    },
    {
      target: "#s-next", click: true,
      title: "Make the next string",
      text: "Click Make the next string. The ticked words go after NOT in a new string, ready to try in the database.",
      done: () => current("s-build"),
      auto: () => {
        if (!$$("#s-noise tbody input[type=checkbox]:checked, #s-unclear tbody input[type=checkbox]:checked").length) {
          const box = $("#s-noise tbody input[type=checkbox]") || $("#s-unclear tbody input[type=checkbox]");
          if (box) box.click();
        }
        $("#s-next").click();
      },
      note: "If nothing happens, tick a word in the table first.",
    },
    {
      target: () => $("#s-string") && $("#s-string").closest(".card"),
      title: "The better string",
      text: "The words you ticked now sit after NOT. Run it in the database, log it, and repeat until the results are clean.",
    },
    {
      target: '#search-steps a[data-sstep="s-log"]', click: true,
      title: "The search log",
      text: "Click Log to see every string you've tried.",
      done: () => current("s-log"),
    },
    {
      target: () => $("#s-log .s-log-card") || $("#s-log .step-head"),
      title: "Every string, on record",
      text: "Each string with its date, database, results and how clean they were. Mark the one you'll use as Best so far, then screen its records in one click. Download the log (Excel) and the audit trail (Word) for your methods.",
    },
    {
      title: "That's the Search builder",
      text: "Now try it with your own brief. When the search is good, its records go straight into Screening; the Screening walkthrough shows what happens there.",
      end: true, next: "screening",
    },
  ];

  /* The engine ----------------------------------------------------------------------------------------------- */

  const T = { name: "", steps: [], index: 0, target: null, waiting: false, timer: null, unlisten: null, seq: 0 };
  let layer;

  function build() {
    if (layer) return;
    layer = document.createElement("div");
    layer.className = "tour";
    layer.innerHTML = `
      <div class="tour-shade tour-shade--top"></div><div class="tour-shade tour-shade--left"></div>
      <div class="tour-shade tour-shade--right"></div><div class="tour-shade tour-shade--bottom"></div>
      <div class="tour-ring" aria-hidden="true"></div>
      <div class="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title">
        <div class="tour-top"><span class="tour-count"></span><span class="tour-turn">Your turn</span>
          <button type="button" class="tour-x" aria-label="End the walkthrough">×</button></div>
        <h2 class="tour-title" id="tour-title"></h2>
        <p class="tour-text"></p>
        <p class="tour-note"></p>
        <div class="tour-buttons">
          <button type="button" class="btn btn--small tour-back">Back</button>
          <span class="tour-gap"></span>
          <button type="button" class="btn btn--small tour-alt"></button>
          <button type="button" class="btn btn--small btn--primary tour-next">Next</button>
        </div>
      </div>`;
    document.body.append(layer);
    $(".tour-x", layer).addEventListener("click", stop);
    $(".tour-back", layer).addEventListener("click", () => go(T.index - 1, -1));
    $(".tour-next", layer).addEventListener("click", onNext);
    $(".tour-alt", layer).addEventListener("click", onAlt);
    document.addEventListener("keydown", (event) => {
      if (!T.name) return;
      if (event.key === "Escape") stop();
    });
    window.addEventListener("resize", () => T.name && position());
  }

  function start(name) {
    closeOffer();
    build();
    T.name = name;
    T.steps = name === "search" ? searchSteps() : screeningSteps();
    // Steps already done (such as opening a part that is open) are left out of the count from the start.
    T.steps.forEach((s) => { s.out = Boolean(s.skip && s.skip()); });
    layer.hidden = false;
    document.body.classList.add("tour-on");
    clearInterval(T.timer);
    T.timer = setInterval(() => T.name && position(), 200);
    go(0, 1);
  }

  function stop() {
    T.seq += 1;
    T.name = "";
    T.waiting = false;
    clearInterval(T.timer);
    if (T.unlisten) T.unlisten();
    T.unlisten = null;
    if (layer) layer.hidden = true;
    document.body.classList.remove("tour-on");
  }

  function resolve(step) {
    if (!step.target) return null;
    const el = typeof step.target === "function" ? step.target() : $(step.target);
    return visible(el) ? el : null;
  }

  async function go(index, direction) {
    const seq = ++T.seq;  // a newer go() (a quick second click) takes over from this one
    if (T.unlisten) T.unlisten();
    T.unlisten = null;
    T.waiting = false;
    if (index < 0) index = 0;
    if (index >= T.steps.length) return stop();
    const step = T.steps[index];
    lock();
    if (step.skip && step.skip()) {
      step.out = true;
      return go(index + direction, direction);
    }
    if (step.prepare) {
      try { await step.prepare(); } catch { /* the step shows what it can */ }
      await sleep(250);
      if (seq !== T.seq) return;
    }
    let target = resolve(step);
    if (step.target && !target) {
      // A part that appears a moment later (after a render) gets a short wait before it is skipped.
      for (let i = 0; i < 10 && !target; i++) {
        await sleep(150);
        if (seq !== T.seq) return;
        target = resolve(step);
      }
      if (!target && (step.optional || step.click)) {
        step.out = true;
        return go(index + direction, direction);
      }
    }
    T.index = index;
    T.target = target;
    if (target) {
      // A part taller than the window is shown from its top, below the top bar.
      const tall = target.getBoundingClientRect().height > window.innerHeight * 0.55;
      if (tall) window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - 140, behavior: "smooth" });
      else target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    render(step);
    if (step.click && target) listen(step, target);
    setTimeout(position, 380);
    setTimeout(position, 800);
  }

  function lock() {
    if (!layer) return;
    $(".tour-card", layer).classList.add("is-busy");
    $$(".tour-buttons button", layer).forEach((b) => { b.disabled = true; });
  }

  function render(step) {
    $$(".tour-buttons button", layer).forEach((b) => { b.disabled = false; });
    const card = $(".tour-card", layer);
    const counts = (s) => !s.start && !s.end && !s.out;
    const counted = T.steps.filter(counts).length;
    const number = T.steps.slice(0, T.index + 1).filter(counts).length;
    $(".tour-count", layer).textContent = step.start || step.end ? (T.name === "search" ? "Search builder" : "Screening") : `Step ${number} of ${counted}`;
    $(".tour-turn", layer).hidden = !step.click;
    $(".tour-title", layer).textContent = step.title;
    $(".tour-text", layer).textContent = step.text;
    const note = $(".tour-note", layer);
    note.textContent = step.note || "";
    note.hidden = !step.note;
    const back = $(".tour-back", layer);
    back.hidden = Boolean(step.start) || T.index === 0;
    const next = $(".tour-next", layer);
    const alt = $(".tour-alt", layer);
    alt.hidden = true;
    next.disabled = false;
    if (step.start) {
      next.textContent = "Start";
      alt.hidden = false;
      alt.textContent = "Not now";
    } else if (step.end) {
      next.textContent = step.next ? "Screening walkthrough" : "Finish";
      alt.hidden = !step.next;
      alt.textContent = "Finish";
    } else if (step.click) {
      next.textContent = "Do it for me";
    } else {
      next.textContent = "Next";
    }
    card.classList.toggle("is-center", !T.target);
    card.classList.remove("is-busy");
    setTimeout(() => next.focus({ preventScroll: true }), 50);
  }

  function listen(step, target) {
    const handler = (event) => {
      if (!target.contains(event.target)) return;
      waitFor(step);
    };
    document.addEventListener("click", handler, true);
    T.unlisten = () => document.removeEventListener("click", handler, true);
  }

  async function waitFor(step) {
    if (T.waiting) return;
    T.waiting = true;
    if (T.unlisten) T.unlisten();
    T.unlisten = null;
    const card = $(".tour-card", layer);
    card.classList.add("is-busy");
    $(".tour-next", layer).disabled = true;
    if (step.wait) {
      $(".tour-note", layer).hidden = false;
      $(".tour-note", layer).textContent = step.wait;
    }
    const index = T.index;
    const deadline = Date.now() + 180000;
    while (T.name && T.index === index && Date.now() < deadline) {
      let ok = false;
      try { ok = step.done ? step.done() : true; } catch { ok = false; }
      if (ok) {
        await sleep(450);
        if (T.name && T.index === index) go(index + 1, 1);
        return;
      }
      await sleep(250);
    }
    if (T.name && T.index === index) {
      // Not done yet (an error, or it is slow): let the person try again.
      T.waiting = false;
      card.classList.remove("is-busy");
      $(".tour-next", layer).disabled = false;
      $(".tour-note", layer).hidden = false;
      $(".tour-note", layer).textContent = "That didn't finish. Try the button again, or use Do it for me.";
      if (T.target) listen(step, T.target);
    }
  }

  function onNext() {
    const step = T.steps[T.index];
    if (step.end) {
      const after = step.next;
      stop();
      if (after) setTimeout(() => start(after), 200);
      return;
    }
    if (step.click && T.target) {
      if (step.auto) step.auto();
      else T.target.click();
      waitFor(step);
      return;
    }
    go(T.index + 1, 1);
  }

  function onAlt() {
    stop();
  }

  function position() {
    if (!layer || layer.hidden) return;
    const step = T.steps[T.index];
    const pad = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const shades = { top: $(".tour-shade--top", layer), left: $(".tour-shade--left", layer), right: $(".tour-shade--right", layer), bottom: $(".tour-shade--bottom", layer) };
    const ring = $(".tour-ring", layer);
    const card = $(".tour-card", layer);
    const target = T.target && document.contains(T.target) ? T.target : (step ? resolve(step) : null);
    if (target !== T.target) T.target = target;
    if (!target) {
      shades.top.style.cssText = "top:0;left:0;width:100%;height:100%";
      shades.left.style.cssText = shades.right.style.cssText = shades.bottom.style.cssText = "display:none";
      ring.style.display = "none";
      card.style.cssText = "";
      return;
    }
    const r = target.getBoundingClientRect();
    const box = { top: Math.max(0, r.top - pad), left: Math.max(0, r.left - pad), right: Math.min(vw, r.right + pad), bottom: Math.min(vh, r.bottom + pad) };
    shades.top.style.cssText = `top:0;left:0;width:100%;height:${box.top}px`;
    shades.bottom.style.cssText = `top:${box.bottom}px;left:0;width:100%;height:${Math.max(0, vh - box.bottom)}px`;
    shades.left.style.cssText = `top:${box.top}px;left:0;width:${box.left}px;height:${Math.max(0, box.bottom - box.top)}px`;
    shades.right.style.cssText = `top:${box.top}px;left:${box.right}px;width:${Math.max(0, vw - box.right)}px;height:${Math.max(0, box.bottom - box.top)}px`;
    ring.style.cssText = `display:block;top:${box.top}px;left:${box.left}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`;

    const cw = Math.min(360, vw - 24);
    const ch = card.offsetHeight || 220;
    let top;
    let left;
    if (vh - box.bottom >= ch + 16) { top = box.bottom + 12; left = r.left; }
    else if (box.top >= ch + 16) { top = box.top - ch - 12; left = r.left; }
    else if (vw - box.right >= cw + 16) { top = r.top; left = box.right + 12; }
    else if (box.left >= cw + 16) { top = r.top; left = box.left - cw - 12; }
    else { top = vh - ch - 16; left = vw - cw - 16; }
    left = Math.min(Math.max(12, left), vw - cw - 12);
    top = Math.min(Math.max(12, top), vh - ch - 12);
    card.style.cssText = `top:${top}px;left:${left}px;width:${cw}px`;
  }

  /* The offer on a first visit, and the menu in the top bar ------------------------------------------------- */

  let offerEl = null;
  function offer() {
    if (remember.get("tour-offered")) return;
    remember.set("tour-offered", "1");
    offerEl = document.createElement("div");
    offerEl.className = "tour-offer";
    offerEl.setAttribute("role", "dialog");
    offerEl.setAttribute("aria-label", "Walkthrough");
    offerEl.innerHTML = `
      <p class="tour-offer-title">New to the portal?</p>
      <p class="tour-offer-text">A walkthrough runs a real search or screening on sample files, with you clicking through. It's in the top bar any time.</p>
      <div class="tour-offer-buttons">
        <button type="button" class="btn btn--small btn--primary" data-tour="search">Search builder</button>
        <button type="button" class="btn btn--small btn--primary" data-tour="screening">Screening</button>
        <button type="button" class="btn btn--small" data-tour="">Not now</button>
      </div>`;
    document.body.append(offerEl);
    $$("button", offerEl).forEach((b) => b.addEventListener("click", () => {
      const name = b.dataset.tour;
      closeOffer();
      if (name) start(name);
    }));
  }

  function closeOffer() {
    if (offerEl) offerEl.remove();
    offerEl = null;
  }

  function wireMenu() {
    const menu = $("#tour-menu");
    if (!menu) return;
    $$("[data-tour]", menu).forEach((b) => b.addEventListener("click", () => {
      menu.open = false;
      start(b.dataset.tour);
    }));
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
  }

  window.PortalTour = { start, stop, offer };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wireMenu);
  else wireMenu();
})();
