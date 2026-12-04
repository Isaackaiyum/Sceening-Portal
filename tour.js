/* Walkthroughs: a detailed, hands-on tour of the Search builder and of Screening, run on the sample files.

   Each tour is split into chapters (Upload, Filters, Topics, ...). Start from the beginning or jump to any chapter
   from the Walkthrough menu in the top bar, or from the chapter list on the tour's card: the tour first sets the app
   up for that chapter (loading the sample files and running what comes before it), then carries on from there.

   Each step highlights one part of the page and explains it. On steps marked "Your turn" the person clicks the real
   control (or "Do it for me") and the tour waits until the app has done it. */
(function () {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const visible = (el) => Boolean(el && !el.closest("[hidden]") && el.getClientRects().length);
  const current = (id) => { const el = document.getElementById(id); return Boolean(el && el.classList.contains("is-current")); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const near = (sel, up) => () => { const el = $(sel); return el && (up ? el.closest(up) : el); };
  const open = (sel) => () => { const el = $(sel); if (el && "open" in el) el.open = true; };
  const has = (name) => typeof window[name] !== "undefined";
  const app = () => (typeof state !== "undefined" ? state : null);
  const remember = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window */ } },
  };

  async function until(test, ms = 60000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { if (test()) return true; } catch { /* not ready */ }
      await sleep(200);
    }
    return false;
  }

  /* Setting the app up for a chapter ----------------------------------------------------------------------- */

  async function screeningMode() {
    if (document.body.dataset.mode !== "screening") { $("#mode-screening").click(); await sleep(300); }
  }
  async function sampleLoaded() {
    await screeningMode();
    const s = app();
    if (!(s && s.dataset && s.requirements)) {
      goStep("step-files");
      $("#load-sample").click();
      await until(() => app().dataset && app().requirements);
    }
  }
  async function topicsReady() {
    await sampleLoaded();
    goStep("step-rules");
    await until(() => $("#retain-editor").value.trim() && visible($("#topic-sources")));
    await sleep(400);
  }
  async function resultsReady() {
    await topicsReady();
    if (!visible($("#records tr.rec-row")) && !(app() && app().lastRun)) {
      $("#run").click();
      await until(() => app().lastRun, 180000);
    }
    goStep("step-results");
    await until(() => visible($("#records tr.rec-row")), 30000);
  }
  async function someKept() {
    await resultsReady();
    if (!$('#records .dec--keep[aria-pressed="true"]')) {
      const rows = $$("#records tr.rec-row").slice(0, 3).map((tr) => Number(tr.dataset.index));
      if (rows.length) await decide(rows, "keep");
      await sleep(300);
    }
  }
  async function aiReady() {
    await someKept();
    goStep("step-ai");
    await until(() => visible($("#pilot-card")), 20000);
  }
  async function promptReady() {
    await aiReady();
    if (!visible($("#pilot-out"))) {
      $("#pilot-make").click();
      await until(() => visible($("#pilot-out")), 60000);
    }
  }
  async function papersReady() {
    await someKept();
    goStep("step-papers");
    await sleep(500);
  }

  async function searchMode() {
    if (document.body.dataset.mode !== "search") { $("#mode-search").click(); await sleep(300); }
  }
  async function projectReady() {
    await searchMode();
    if (!SearchUI.project()) {
      SearchUI.go("s-brief");
      $("#s-sample").click();
      await until(() => SearchUI.project());
    }
  }
  async function loggedReady() {
    await projectReady();
    if (!(SearchUI.project().attempts || []).length) {
      SearchUI.go("s-build");
      await sleep(300);
      $("#s-next").click();
      await until(() => (SearchUI.project().attempts || []).length, 30000);
    }
  }
  async function checkedReady() {
    await loggedReady();
    SearchUI.go("s-check");
    await sleep(400);
    if (!SearchUI.analysis()) {
      $("#s-sample-export").click();
      await until(() => SearchUI.analysis(), 60000);
    }
  }

  async function sampleReply() {
    const session = app().session;
    const data = await apiJson(`/api/pilot/sample-reply?session=${encodeURIComponent(session)}&batch=1`);
    const select = $("#pilot-batch");
    if (select) { select.value = "1"; select.dispatchEvent(new Event("change", { bubbles: true })); }
    $("#pilot-reply").value = data.text;
  }

  /* Screening ------------------------------------------------------------------------------------------------- */

  const screening = {
    name: "Screening",
    minutes: 15,
    mode: "screening",
    // The app page each chapter's steps are on (a step can name its own with "page"), so Back and chapter jumps
    // always show the right one.
    pages: {
      "Upload": "step-files", "Filters": "step-limits", "Topics": "step-rules", "Results": "step-results",
      "Charts and flow": "step-results", "Downloads and audit trail": "step-results", "AI check": "step-ai", "Papers": "step-papers",
    },
    chapters: {
      "Upload": screeningMode,
      "Filters": async () => { await sampleLoaded(); goStep("step-limits"); },
      "Topics": topicsReady,
      "Results": resultsReady,
      "Charts and flow": resultsReady,
      "Downloads and audit trail": resultsReady,
      "AI check": aiReady,
      "Papers": papersReady,
      "History and backup": screeningMode,
    },
    steps: () => [
      { start: true, title: "Screening walkthrough",
        text: "A complete tour of Screening on sample files: about 70 short steps in nine chapters, from uploading files to "
          + "the audit trail. Read each note, click Next, and on steps marked “Your turn” click the highlighted control "
          + "yourself (or Do it for me). Use the chapter list on this card to jump around. The sample files replace "
          + "whatever is loaded in this tab; your past runs stay in History, and this sample run is added there too." },

      // 1. Upload
      { chapter: "Upload", page: null, target: "#mode-screening", click: true, skip: () => document.body.dataset.mode === "screening",
        title: "Open Screening", done: () => document.body.dataset.mode === "screening",
        text: "The portal has two parts. The Search builder makes the database search; Screening sorts the records it found. Click Screening." },
      { chapter: "Upload", prepare: () => goStep("step-files"), target: "#load-sample", click: true, wait: "Loading the sample files…",
        title: "Load the sample files", done: () => Boolean(app().dataset && app().requirements),
        text: "With your own work you'd drop your files in the two boxes above. For the tour, click to load a sample brief (a review of leadership competence) and 1,518 sample records." },
      { chapter: "Upload", target: "#drop-req", title: "The project brief",
        text: "A Word, text or Markdown file describing the review, such as the grant proposal. Only the part about the project is read: budgets, CVs, timelines and references are skipped. Add another brief adds a second file, for example separate inclusion criteria. The × beside a file takes it out again, if you added the wrong one." },
      { chapter: "Upload", target: "#drop-data", title: "The records",
        text: "CSV or Excel exports from Scopus, Web of Science, EBSCO, ProQuest, PubMed and others. The line under the file name gives the number of records and the years they span. Add another export stacks several exports into one list; each keeps its own columns, and each has its own × to take it out again." },
      { chapter: "Upload", prepare: open("#mapping-card"), target: "#mapping-card", title: "Columns used",
        text: "The portal finds the title, abstract, keywords, year, document type, affiliations and DOI columns by itself. Check them here, and change any it got wrong, for example if your export calls the abstract “Summary”." },
      { chapter: "Upload", target: near("#save-settings", "div"), title: "Save and load settings",
        text: "Save settings writes every filter and both topic lists to a small file. Load settings brings them back, so a screening can be repeated exactly next month, or shared with a co-author." },
      { chapter: "Upload", target: "#next", click: true, title: "On to the filters", done: () => current("step-limits"),
        text: "The bar at the bottom always shows where to go next, with a one-line summary on the left. Click Next: Filters." },

      // 2. Filters
      { chapter: "Filters", target: near("#year-start", ".setting, .card"), title: "Years",
        text: "Each bar is one year: taller means more records that year. Type the first and last year to keep. Records outside the range are left out; records with no readable year are kept and marked in the workbook. When your brief names a period (here, 2010 to 2024), a gold note offers it: Use these years fills it in. Use the full range resets it." },
      { chapter: "Filters", target: near("#exclude-reviews", ".setting"), title: "Books, book reviews and editorials",
        text: "Switch on to leave out items that aren't research papers, recognised from the document type or titles such as “Book review:”. Systematic reviews and literature reviews stay in." },
      { chapter: "Filters", target: "#duplicates-setting", optional: true, title: "Duplicates",
        text: "Records with the same title and year, common when exports from two databases overlap. The first copy is kept; the others are left out with the reason “Duplicate title”." },
      { chapter: "Filters", target: near("#exclude-nations", ".setting"), title: "Studies about certain countries",
        text: "Switch on, then type countries or pick a whole region from Choose a region. Countries found in your records are listed with their counts to pick from. A paper is left out only when the one country it is about is on your list; papers naming several countries stay in." },
      { chapter: "Filters", prepare: open("#more-filters"), target: "#more-filters", title: "More filters",
        text: "Extra keywords to keep (added to the keep list). Keep only papers that match a topic: strict matching, which leaves out papers matching none of your keep topics. Priority regions: papers from these regions are scored higher. Named universities, and cities, states or regions to leave out, optionally checked in the authors' affiliations too." },
      { chapter: "Filters", target: "#next", click: true, title: "On to the topics", done: () => current("step-rules") && Boolean($("#retain-editor").value.trim()),
        text: "Click Next: Topics. The portal reads the brief and the records and suggests what to keep and what to leave out.", wait: "Reading the brief and the records…" },

      // 3. Topics
      { chapter: "Topics", target: "#rules-jump", optional: true, title: "This step's parts",
        text: "This is the longest step, so these buttons jump to each part: your two lists, more you could leave out, where the words came from, and every key phrase and tag." },
      { chapter: "Topics", target: near("#retain-editor", ".card"), title: "Keep papers about",
        text: "One topic per line, written Name: word, word. The portal wrote these from your brief. A * matches any ending: lead* finds lead, leader and leadership. The number left of each line is how many papers it matches, updated as you type. Restore suggestions brings back the original lines." },
      { chapter: "Topics", target: near("#noise-editor", ".card"), title: "Leave out papers about",
        text: "Same format. A paper matching a word here is left out, even if other words of it match the keep list. A word can't be on both lists: put a leave-out word on the keep list and it comes off this one. A word is only suggested when three checks agree: it names a subject, not a research method; the papers it is on are about something else (they read clearly less like your brief, or lack its setting); and leaving it out spares the papers you want. Delete a word or a whole line to keep those papers." },
      { chapter: "Topics", target: near("#noise-in-abstract", "label"), title: "Also look in abstracts",
        text: "On: a leave-out word anywhere in the title, keywords or abstract removes a paper. Off: only titles and keywords count, so a passing mention in the abstract doesn't remove it." },
      { chapter: "Topics", target: "#noise-broad", optional: true, title: "A word that may be too broad",
        missing: "None of the sample's leave-out words is too broad, so the note isn't showing. With your own files it appears above the topic lists whenever one is.",
        text: "When a leave-out word would also remove papers whose titles are on your topic, the portal names it here, before you run. Open that topic's card further down to see the papers it would remove." },
      { chapter: "Topics", target: "#themes-block", optional: true, title: "Themes your brief never mentions",
        text: "Groups of words that turn up together on the same papers: a kind of institution, a profession, a place. The red pill counts the papers; the gold one counts how many of those also match your keep topics, which you'd lose by leaving the theme out. Each theme also says Likely noise (its papers read clearly less like your brief) or Mostly on your topic (a setting or group within your field); likely noise comes first. None is ticked: you decide." },
      { chapter: "Topics", target: () => $("#themes-list .theme .src-btn"), click: true, optional: true, title: "Your turn: see a theme's papers",
        done: () => visible($("#themes-list .theme-papers:not([hidden])")),
        text: "Click Papers to list the papers behind this theme." },
      { chapter: "Topics", target: () => $("#themes-list .theme-papers:not([hidden])"), optional: true, title: "A paper list",
        text: "Each paper with its year and the keep and leave-out words it has: keep words underlined in green, leave-out words tinted red. Tick papers, or Select all, then Mark ticked Keep, Maybe or Reject to decide them right here." },
      { chapter: "Topics", target: () => $("#themes-list .theme .theme-words"), optional: true, title: "Leave out a theme, or one word",
        text: "Tick the box by the theme's name to put all its words on the leave-out list. Or click one word to add only that word; its papers get ticked in the list above, ready to mark." },
      { chapter: "Topics", target: "#side-block", optional: true, title: "Single tags beside your topic",
        text: "Keywords whose papers also match your keep topics, so none is ticked. Tick any that is too narrow for your review to put it on the leave-out list." },
      { chapter: "Topics", prepare: open("#topic-sources"), target: () => $("#topic-sources > summary") || $("#topic-sources"), title: "Where these words came from",
        text: "Every line of both lists as a card: green cards keep, red cards leave out. The pill on each card says how many papers the line matches or leaves out; Papers lists them." },
      { chapter: "Topics", target: () => $('#sources-retain .src-topic-toggle[aria-expanded="false"]') || $("#sources-retain .src-topic-toggle"), click: true,
        title: "Your turn: open a topic card", done: () => visible($("#sources-retain .src-topic-body:not([hidden])")),
        text: "Click the topic's name to see its words." },
      { chapter: "Topics", target: () => $("#sources-retain .src-topic-body:not([hidden]) .src-terms"), title: "Each word and where it came from",
        text: "From your brief: the brief names it (the quote shows where). From your records: a keyword on many of your papers. Ticked by you, or Added by you. Papers: how many papers the word matches." },
      { chapter: "Topics", target: () => $("#sources-retain .src-topic-body:not([hidden]) .src-btn--small"), click: true,
        title: "Your turn: why is this word here?", done: () => visible($("#sources-retain .src-detail:not([hidden])")),
        text: "Click Why and papers for this word." },
      { chapter: "Topics", target: () => $("#sources-retain .src-detail:not([hidden])"), title: "The reason, with the papers",
        text: "The reason in words: the sentence of your brief it came from, or for a leave-out word how many papers it is on, that your brief never mentions it, and how many of those papers also match your keep list. Below, the papers themselves." },
      { chapter: "Topics", target: () => $("#sources-noise .src-topic"), optional: true, title: "Leave-out cards",
        text: "They work the same way. A gold “… look on-topic” tag warns that the line removes papers whose titles are on your topic, because one of its words is in their abstract. Open it to decide whether the word should stay." },
      { chapter: "Topics", prepare: open("#more-topics"), target: "#more-topics", optional: true, title: "Key phrases and frequent tags",
        text: "Everything the portal found, including what it did not suggest. Key phrases in your brief, with how strongly each stands out. Frequent tags in your records: switch between the ones suggested to leave out and the other frequent ones, each with the reason it was or wasn't suggested." },
      { chapter: "Topics", target: "#run", click: true, wait: "Screening the records…", title: "Run the screening",
        done: () => visible($("#records tr.rec-row")),
        text: "Click Run screening. Every record is checked against the filters and both lists, and gets a reason." },

      // 4. Results
      { chapter: "Results", target: ".metrics", title: "The totals",
        text: "Records in the upload, how many were kept (retained) and how many were left out (rejected), with their shares." },
      { chapter: "Results", target: "#missing-years", optional: true, title: "Records with no year",
        missing: "Every sample record has a year, so this note isn't showing.",
        text: "How many records had no readable year. The year range couldn't apply to them, so they were kept; the workbook shows them with an empty year." },
      { chapter: "Results", prepare: open("#lang-card"), target: "#lang-card", optional: true, title: "Papers in other languages",
        missing: "The sample papers are all in English, so this panel isn't showing. With your own files it appears under the totals when some titles are in other languages.",
        text: "How many titles are in each language. Click a language to list only its papers. In Chrome or Edge on a computer, Translate gives a language's titles English versions right here: the browser's own translator, which works on your computer once the language is downloaded. The English shows on the records and goes into the workbook. Each record also links to Google Translate." },
      { chapter: "Results", target: "#check-note", optional: true, title: "Worth a second look",
        missing: "No sample paper needs a second look, so this note isn't showing. With your own files it appears above the list, and Worth a second look is also a choice in the Filter menu on the Rejected tab.",
        text: "Left-out papers whose titles are on two or more of your keep topics, removed only by a leave-out word in the abstract or keywords. Show them lists them. Check them before you trust the cut." },
      { chapter: "Results", target: () => $("#preview .segmented"), title: "Retained, Rejected, Shortlist",
        text: "Retained: the papers kept, best match first. Rejected: the papers left out, grouped by reason. Shortlist: the papers you mark Keep or Maybe." },
      { chapter: "Results", target: "#preview-search", title: "Search",
        text: "Searches titles and abstracts. Words are joined with AND; use quotes for a phrase, and OR, NOT and brackets, for example “teacher leadership” AND (university OR college) NOT school." },
      { chapter: "Results", target: "#preview-filter", title: "Filter",
        text: "On Retained, show one topic. On Rejected, show one reason, including Worth a second look." },
      { chapter: "Results", prepare: open("#preview .filters-more"), target: "#preview .filters-more", title: "Sort and filter",
        text: "Sort by best match, most cited, newest or oldest. Show only papers you've marked Keep, Maybe or Reject, or not yet decided. Filter by document type or language." },
      { chapter: "Results", target: "#preview .key", title: "How to read the list",
        text: "Green words matched a keep topic; red words are why a paper was left out. The keyboard line lists the shortcuts, coming up shortly." },
      { chapter: "Results", target: () => $("#records thead"), title: "The columns",
        text: "Score: 0 to 100, how strongly the paper matches your keep topics, with the title counting most. Paper: title, year and journal. Topic: the keep topic it matches best. Why: the reason it was kept or left out, in plain words." },
      { chapter: "Results", target: () => $("#records tr.rec-row .rec-title"), click: true, title: "Your turn: open a paper",
        done: () => visible($("#records tr.rec-detail:not([hidden])")), auto: () => $("#records tr.rec-row").click(),
        text: "Click a title to open the full record." },
      { chapter: "Results", target: () => $("#records tr.rec-detail:not([hidden]) .rec-reason"), optional: true, title: "Why, in full",
        text: "The reason in plain words. Under it, Rule that decided it is the exact rule, word for word, as written in the workbook and the audit trail." },
      { chapter: "Results", target: () => $("#records tr.rec-detail:not([hidden]) .rec-fields"), optional: true, title: "Every field",
        text: "Every column from your file for this paper, with keep words in green and leave-out words in red, and the DOI as a link." },
      { chapter: "Results", target: () => $("#records tr.rec-row .dec--keep"), click: true, title: "Your turn: decide",
        done: () => Boolean($('#records .dec--keep[aria-pressed="true"]')),
        text: "Keep, Maybe or Reject. Your decisions go into the Excel workbook, the shortlist, the screening flow and the AI step. Click Keep." },
      { chapter: "Results", target: () => $("#records tr.rec-row .decide"), title: "Changing a decision",
        text: "Click a pressed button again to clear it. A paper you Reject moves to the workbook's Rejected sheet and is left out of the AI step. On the Rejected tab, papers show a light Reject already; Keep or Maybe brings one back." },
      { chapter: "Results", target: "#preview .key-keys", optional: true, title: "Faster with the keyboard",
        text: "Click a paper, then ↑ and ↓ move between papers, Enter opens one, and K, M or R marks it Keep, Maybe or Reject and moves to the next. A few hundred papers go quickly this way." },
      { chapter: "Results", target: () => $("#records tr.rec-row .dec--similar"), click: true, title: "Your turn: find similar papers",
        done: () => visible($("#similar-card")), wait: "Finding similar papers…",
        text: "Similar lists the 15 papers whose wording is closest to this one, kept or not. Good for finding papers the rules missed. Click Similar." },
      { chapter: "Results", target: "#similar-card", title: "Papers like this one",
        prepare: async () => { if (!visible($("#similar-card"))) { const b = $("#records tr.rec-row .dec--similar"); if (b) { b.click(); await until(() => visible($("#similar-card")), 8000); } } },
        text: "Each with how close it is, whether it was kept, and the same Keep, Maybe and Reject buttons. Close hides the list.",
        after: () => { const b = $("#similar-close"); if (b && visible(b)) b.click(); } },
      { chapter: "Results", target: "#pager", optional: true, title: "Pages",
        text: "25 papers per page. Your place, search and filters stay as you move between pages." },

      // 5. Charts and flow
      { chapter: "Charts and flow", prepare: () => { open("#more-results")(); window.dispatchEvent(new Event("resize")); },
        target: () => $("#chart-status") && $("#chart-status").closest("figure"), title: "Retained and rejected",
        text: "The split at a glance, for a slide or a progress meeting. Hover for the numbers." },
      { chapter: "Charts and flow", target: () => $("#chart-pillars") && $("#chart-pillars").closest("figure"), title: "Retained papers by topic",
        text: "How many retained papers each keep topic accounts for: which parts of your brief the literature covers well, and which hardly at all." },
      { chapter: "Charts and flow", target: "#stages-card", optional: true, title: "Why papers were rejected",
        text: "Every reason with its count and share of the rejected papers: year range, duplicates, reviews, countries, leave-out topics. Click a reason to list exactly those papers on the Rejected tab." },
      { chapter: "Charts and flow", target: "#prisma-card", optional: true, title: "Screening flow",
        text: "A PRISMA-style count: records identified, duplicates removed, screened, excluded at each stage, retained, and how many you've marked Keep, Maybe or Reject or not yet reviewed. These are the numbers for the PRISMA diagram in your report." },

      // 6. Downloads and audit trail
      { chapter: "Downloads and audit trail", prepare: () => { $("#step-results").scrollIntoView({ block: "start" }); },
        target: "#download", title: "Download Excel",
        text: "The full workbook. Sheets: Retained Clean Corpus, Rejected Audit Proof (grouped by reason), All Records Combined, and Run Settings (every setting and rule). Each record has its status, topic, score, reason in words, the exact rule, your decision and every original column, with matched words coloured. Click it any time; the file downloads." },
      { chapter: "Downloads and audit trail", prepare: () => { const m = $(".results-actions details.menu"); if (m) m.open = true; },
        target: () => $(".results-actions .menu-pop"), title: "More downloads",
        text: "RIS and BibTeX: your Keep papers with authors, year, journal, DOI and abstract, for Zotero, EndNote, Mendeley or LaTeX. Audit trail: a Word report of this run, covered next. Methods paragraph: the screening written up for a report." },
      { chapter: "Downloads and audit trail", target: "#export-trail", title: "The audit trail",
        text: "A Word report in the look of this app that lets someone check and repeat the screening. It opens with What you did: everything you uploaded, ticked, changed, ran, marked and downloaded, in order, with times. Then each step as it was run: the files with fingerprints, every filter, both topic lists with your changes to the suggestions and where each word came from, how many records each check removed, your decisions with titles, and the AI step with its prompts and replies. Earlier runs get a line each. History has one for every past run." },
      { chapter: "Downloads and audit trail", target: "#export-methods", click: true, title: "Your turn: the methods paragraph",
        done: () => $("#methods-dialog").open, wait: "Writing it…",
        text: "Click Methods paragraph." },
      { chapter: "Downloads and audit trail", target: "#methods-dialog", title: "Ready for your report",
        prepare: async () => { if (!$("#methods-dialog").open) { $("#export-methods").click(); await until(() => $("#methods-dialog").open, 8000); } },
        text: "How the screening was done, with its numbers: databases, years, topics, counts at each step, the papers flagged for a second look, your decisions and the AI step. Edit it in the box, then Copy.",
        after: () => { const b = $("#methods-close"); if (b && $("#methods-dialog").open) b.click(); const m = $(".results-actions details.menu"); if (m) m.open = false; } },
      { chapter: "Downloads and audit trail", target: "#next", click: true, title: "On to the AI check", done: () => current("step-ai"),
        text: "Click Next: AI check." },

      // 7. AI check
      { chapter: "AI check", target: () => $("#step-ai .step-head"), title: "Check with your own AI",
        text: "An optional second opinion. A free AI chat such as Gemini, ChatGPT or Claude reads your retained papers and says keep, maybe or reject, using your Keep papers as examples. You copy and paste; nothing is sent from the portal." },
      { chapter: "AI check", target: near("#pilot-brief", ".ai-field"), title: "The project brief",
        text: "Summary gives the AI the brief's title, the sentences that best say what the project will do, and its key topics; Full brief gives all of it. Edit anything before making the prompt." },
      { chapter: "AI check", target: "#pilot-criteria", title: "How to judge each paper",
        text: "When to say keep, maybe and reject. The defaults suit most reviews; write your own inclusion and exclusion criteria here." },
      { chapter: "AI check", target: near("#pilot-size", ".ai-settings"), title: "Files and scores",
        text: "Papers per file: the retained papers go to the AI in files of this size; smaller files make it less likely to skip papers. All in one file suits an AI that takes large files. Also ask for a match score adds a 0 to 100 score, used to rank the recommendations." },
      { chapter: "AI check", target: "#pilot-make", click: true, title: "Your turn: make the prompt", done: () => visible($("#pilot-out")), wait: "Making the prompt…",
        text: "Click Make the prompt." },
      { chapter: "AI check", target: "#pilot-prompt", title: "The prompt",
        text: "Bold text is the fixed template; the rest comes from your project. Click into it to edit; Reset to the generated prompt undoes your edits." },
      { chapter: "AI check", target: "#pilot-picked", optional: true, title: "The example papers",
        text: "Your Keep papers (up to 40) go into the prompt as examples, so the AI learns what you want. Open the list to see them." },
      { chapter: "AI check", target: "#pilot-copy", title: "Copy the prompt",
        text: "Copy prompt, then open a new chat in your AI and paste it." },
      { chapter: "AI check", target: "#pilot-batches", title: "The files",
        text: "One row per file of retained papers. Download a file and attach it in the chat after the prompt; one new chat per file. Add its reply jumps to the reply box for that file. The bar shows how many of its papers have answers." },
      { chapter: "AI check", prepare: sampleReply, target: near("#pilot-reply", ".ai-reply"), title: "The AI's reply",
        text: "The AI answers as a short table: id, verdict, reason. Paste it here, choose which file it answers, and Add reply; or upload it as a CSV. For the tour, a made-up sample reply for File 1 is already pasted in, marked as a sample." },
      { chapter: "AI check", target: "#pilot-add", click: true, title: "Your turn: add the reply", done: () => visible($("#pilot-result")), wait: "Adding the reply…",
        text: "Click Add reply." },
      { chapter: "AI check", target: "#pilot-summary", title: "What the AI said",
        text: "How many papers the AI marked keep, maybe and reject, and how many still have no answer." },
      { chapter: "AI check", target: near("#pilot-top", ".ai-settings"), title: "How many to recommend",
        text: "Recommend at most this many papers, or No limit. The AI's keep papers come first, ranked by its match score when it gave one, then by the screening score." },
      { chapter: "AI check", target: "#pilot-table", title: "Recommended papers",
        text: "In rank order, each with the AI's verdict and reason, and your own Keep, Maybe or Reject. Where you and the AI disagree, open the paper and decide." },
      { chapter: "AI check", target: near("#pilot-rec-csv", ".ai-downloads"), title: "Downloads",
        text: "Recommendations (CSV): the ranked list. All AI verdicts (CSV): every answer. Audit trail (Word): the run with every prompt and reply, for your methods." },
      { chapter: "AI check", target: "#next", click: true, title: "On to the papers", done: () => current("step-papers"),
        text: "Click Next: Papers." },

      // 8. Papers
      { chapter: "Papers", target: () => $("#step-papers .pp-source") && $("#step-papers .pp-source").closest(".pp-field"), title: "Which papers",
        text: "The AI's recommendations, your Keep papers, or both. The counts show how many each choice gives." },
      { chapter: "Papers", target: near("#pp-email", ".pp-field"), title: "Your email",
        text: "Unpaywall, the free open-access finder, asks for one so it can tell you if something breaks. It is sent only with the look-ups." },
      { chapter: "Papers", prepare: () => { const d = $("#step-papers .pp-more"); if (d) d.open = true; }, target: () => $("#step-papers .pp-more"), title: "Library link (optional)",
        text: "If your library gives a link prefix (EZproxy or OpenAthens, ending in url=), paste it and every DOI link goes through your library login." },
      { chapter: "Papers", target: () => $("#step-papers .pp-go"), title: "Find and download",
        text: "For each paper the portal asks Unpaywall, OpenAlex and ERIC for a free, legal copy and downloads it. Stop halts it; papers already found are kept. Test the connection checks those sources can be reached from your network." },
      { chapter: "Papers", title: "After a search",
        text: "Tiles count Downloaded, Free online, Try the library, Needs a request and Not found; click one to show only those. Each paper has Get it links (the free copy, the database record, the DOI through your library, Google Scholar), and links you've opened change colour. Drop PDFs you got yourself into the box: they are matched to their paper by DOI or title. Then Download the PDFs (ZIP), Download the list (Excel, with a sheet of papers to get by hand) or Copy citations for a library request." },

      // 9. History and backup
      { chapter: "History and backup", page: null, target: "#history-open", click: true, title: "Your turn: open History",
        done: () => visible($("#history-panel")) || visible($("#s-history-panel")), text: "Click History." },
      { chapter: "History and backup", target: () => $("#history-list .history-item"), optional: true, title: "A past run",
        text: "Each screening, newest first, with its files and counts. Download workbook gets its Excel file again. Open this run brings back its files, settings, decisions and AI replies. Audit trail gives its Word report. Delete removes it." },
      { chapter: "History and backup", target: () => $("#history-panel .drawer-tools"), optional: true, title: "Find and clear",
        text: "Filter the runs by file name. Clear all removes every run; it asks for a second click first." },
      { chapter: "History and backup", target: () => $("#history-panel .history-backup"), optional: true, title: "Back up and restore",
        text: "Back up (ZIP) saves every run and search in one file: keep it somewhere safe, or move your work to another computer or between the web and desktop versions. Restore a backup adds the runs from such a file.",
        after: () => { if (typeof closeHistory === "function") closeHistory(); } },

      { end: true, title: "That's all of Screening",
        text: "Now try it with your own brief and records: go back to step 1 and drop them in. Any chapter can be replayed from the Walkthrough menu in the top bar." },
    ],
  };

  /* Search builder ----------------------------------------------------------------------------------------- */

  const search = {
    name: "Search builder",
    minutes: 8,
    mode: "search",
    pages: { "Brief": "s-brief", "Build": "s-build", "Check the results": "s-check", "Log": "s-log" },
    chapters: {
      "Brief": async () => { await searchMode(); SearchUI.go("s-brief"); },
      "Build": async () => { await projectReady(); SearchUI.go("s-build"); },
      "Check the results": checkedReady,
      "Log": async () => { await loggedReady(); SearchUI.go("s-log"); },
    },
    steps: () => [
      { start: true, title: "Search builder walkthrough",
        text: "A complete tour of the Search builder on a sample brief: about 35 short steps in four chapters. You'll build a "
          + "Boolean string, see what it brought back, make a better one and keep a log for your methods. On steps marked "
          + "“Your turn”, click the highlighted control yourself (or Do it for me). Use the chapter list on this card to jump." },

      // 1. Brief
      { chapter: "Brief", page: null, target: "#mode-search", click: true, skip: () => document.body.dataset.mode === "search",
        title: "Open the Search builder", done: () => document.body.dataset.mode === "search",
        text: "The first part of the portal writes the search string for the database. Click Search builder." },
      { chapter: "Brief", prepare: () => SearchUI.go("s-brief"), target: "#s-drop", title: "Start from your brief",
        text: "Drop your brief (Word or text), or type a few lines about the review in the box. Only the part about the project is read; budgets, CVs and references are skipped." },
      { chapter: "Brief", target: near("#s-db", ".card"), title: "The database",
        text: "Each database has its own syntax: EBSCO uses TI, AB and SU fields; Scopus TITLE-ABS-KEY; Web of Science TS=; PubMed [tiab]. Pick the one you'll search; every other one's version is shown too." },
      { chapter: "Brief", target: "#s-recent", optional: true, title: "Continue a search",
        missing: "There are no saved searches in this browser yet, so the list isn't showing. After your first search it appears here.",
        text: "Your recent searches, to carry on where you left off. All searches opens the full list." },
      { chapter: "Brief", target: "#s-sample", click: true, wait: "Writing the search…", title: "Your turn: use the sample brief",
        done: () => current("s-build") && Boolean($("#s-string").value.trim()),
        text: "Click to start from a sample brief." },

      // 2. Build
      { chapter: "Build", target: near("#s-string", ".card"), title: "The search string",
        text: "Ready for the database's advanced search. Type in the box, or change the brackets below and it rewrites itself." },
      { chapter: "Build", target: near("#s-copy", "div"), title: "Copy, and other syntaxes",
        text: "Copy gives the string as one line, ready to paste. The menu beside it rewrites it for another database." },
      { chapter: "Build", target: "#s-warnings", optional: true, title: "Warnings",
        missing: "The sample string has nothing to warn about, so there are no warnings below the box right now.",
        text: "Things worth fixing before you run it, such as a word so short or common it would flood the results." },
      { chapter: "Build", prepare: open("#s-others"), target: "#s-others", optional: true, title: "The same search elsewhere",
        text: "The string in every other database's syntax, to run the same search in Scopus, Web of Science or PubMed.",
        after: () => { const d = $("#s-others"); if (d) d.open = false; } },
      { chapter: "Build", target: () => $("#s-blocks .s-block"), title: "One bracket per idea",
        text: "Each bracket is one idea from the brief. Its words are joined by OR, and brackets are joined by AND. The tick turns a bracket on or off; the name is only a label; Search in sets the field (title, abstract, subject or all of them); × on a word removes it; × at the top right removes the bracket." },
      { chapter: "Build", target: () => $("#s-blocks .s-block .s-add-row"), title: "Adding words",
        text: "Type a word, or a phrase in quotes, and press Enter. A * matches any ending: competenc* finds competence, competency and competencies." },
      { chapter: "Build", target: "#s-add-block", title: "Another idea",
        text: "Add a bracket for another idea; it is joined to the others by AND, which narrows the results." },
      { chapter: "Build", target: near("#s-excl-list", ".card"), title: "Leave out (NOT)",
        text: "Words that bring in noise, each with the field to look in. You can add them here; the Check the results step adds them for you." },
      { chapter: "Build", target: "#s-limits-card", optional: true, title: "Set these in the database's filters",
        text: "Limits from your brief, such as years, language or document type, that belong in the database's filter panel rather than in the string." },
      { chapter: "Build", prepare: open("#s-versions-card"), target: "#s-versions-card", optional: true, title: "Every database's version",
        text: "Side by side, each ready to copy." },
      { chapter: "Build", target: "#s-reset", optional: true, title: "Back to the suggestion",
        text: "Undo your changes and return to the string the portal suggested." },
      { chapter: "Build", target: "#s-next", click: true, title: "Your turn: log the string", done: () => current("s-check"),
        text: "After running the string in the database, log it, so every string you tried is on record with its results. Click Log this string." },

      // 3. Check the results
      { chapter: "Check the results", target: () => $("#s-check .s-attempt-pick"), optional: true, title: "Which string",
        text: "The string these results belong to. Show the string, just below, displays it." },
      { chapter: "Check the results", target: near("#s-results", "div"), title: "The number of results",
        text: "Type how many results the database showed. It goes into the log." },
      { chapter: "Check the results", target: "#s-export-drop", title: "The exported records",
        text: "Export the results from the database as CSV (in EBSCO: select all, Export, CSV) and drop the file here; several files if it exports in parts." },
      { chapter: "Check the results", target: "#s-sample-export", click: true, wait: "Reading the records…", title: "Your turn: use the sample export",
        done: () => visible($("#s-analysis")), text: "Click to use a sample export made for the sample brief." },
      { chapter: "Check the results", target: "#s-tiles", title: "How clean were the results?",
        text: "Downloaded: all the records. Look on-topic: a word from your brief is in the title. Unclear: none of your brief's words in the title. Look like noise: words from the off-topic list. An estimate from words alone." },
      { chapter: "Check the results", target: () => $("#s-tiles .s-tile--noise") || $("#s-tiles .s-tile"), click: true, title: "Your turn: open a tile",
        done: () => Boolean($("#s-tile-papers").childElementCount), text: "Click Look like noise to see those papers." },
      { chapter: "Check the results", target: "#s-tile-papers", title: "The papers behind a tile",
        text: "Check a few titles: are they really off topic? Click the tile again to close the list." },
      { chapter: "Check the results", target: "#s-noise", title: "Words that let noise in",
        text: "Each word found on the noise papers. Papers: how many records it would remove. Look on-topic: how many of those look relevant and would be lost too. The menu sets where NOT looks: title, abstract or both. Tick the words to leave out." },
      { chapter: "Check the results", target: () => $("#s-noise .s-expand"), click: true, optional: true, title: "Your turn: see a word's papers",
        done: () => $("#s-noise .s-expand[aria-expanded='true']") !== null, text: "Click the arrow beside a word to see its papers." },
      { chapter: "Check the results", target: "#s-unclear-head", optional: true, title: "On unclear papers",
        text: "Words on papers with none of your brief's words in the title. Some may still be papers you want, so none is ticked: open each to check." },
      { chapter: "Check the results", target: "#s-themes-head", optional: true, title: "Themes your brief never mentions",
        text: "Groups of words that keep turning up together, such as a kind of institution or profession. These papers can look on-topic, so none is ticked." },
      { chapter: "Check the results", target: "#s-effect", optional: true, title: "The trade-off",
        text: "What the ticked words would do: how many records they remove, and how many of those look on-topic. Aim to remove noise without losing good papers." },
      { chapter: "Check the results", target: "#s-adds-card", optional: true, title: "Words to consider adding",
        text: "Frequent words on the on-topic papers that your string doesn't use yet. Adding one can find papers the database missed." },
      { chapter: "Check the results", target: "#s-next", click: true, title: "Your turn: make the next string", done: () => current("s-build"),
        auto: () => {
          if (!$$("#s-noise tbody input[type=checkbox]:checked, #s-unclear tbody input[type=checkbox]:checked").length) {
            const box = $("#s-noise tbody input[type=checkbox]") || $("#s-unclear tbody input[type=checkbox]");
            if (box) box.click();
          }
          $("#s-next").click();
        },
        note: "If nothing happens, tick a word in the table first.",
        text: "Click Make the next string. The ticked words go after NOT in a new string, ready to run in the database." },
      { chapter: "Check the results", page: "s-build", target: "#s-string", title: "The better string",
        text: "The ticked words now sit after NOT. Run it in the database, log it, check its results, and repeat until they're clean." },

      // 4. Log
      { chapter: "Log", page: "s-build", target: '#search-steps a[data-sstep="s-log"]', click: true, title: "Your turn: open the log", done: () => current("s-log"),
        text: "Click Log." },
      { chapter: "Log", target: () => $("#s-log .s-log-card"), title: "Every string, on record",
        text: "Each string with its number, date, database, the results it found and how clean they were, so your search can be reported and repeated." },
      { chapter: "Log", target: () => $("#s-log .s-verdict"), optional: true, title: "A verdict for each string",
        text: "Mark the one you'll use as Best so far. Its records can then go straight into Screening." },
      { chapter: "Log", target: () => $("#s-log .s-notes"), optional: true, title: "Notes",
        text: "What worked and what leaked in. The notes go into the audit trail." },
      { chapter: "Log", target: () => $("#s-log .s-log-tools"), title: "Download the log",
        text: "Download log (Excel): every string with its results, for your appendix. Download audit trail (Word): what you did string by string, then the brief, every string with its results, the words added and taken out, your notes and the chosen string written for each database." },
      { chapter: "Log", target: "#history-open", click: true, title: "Your turn: all searches", done: () => visible($("#s-history-panel")),
        text: "In the Search builder, History lists your searches. Click it." },
      { chapter: "Log", target: "#s-history-panel", title: "Your searches",
        text: "Open one to carry on, or delete it. Back up (ZIP) at the bottom saves every search and screening run in one file.",
        after: () => { if (window.SearchUI) SearchUI.closeHistory(); } },

      { end: true, next: "screening", title: "That's the Search builder",
        text: "Try it with your own brief. When the search is good, Screen these records in the log sends its records to Screening; the Screening walkthrough covers what happens there." },
    ],
  };

  const TOURS = { screening, search };

  /* The engine ----------------------------------------------------------------------------------------------- */

  const T = { name: "", steps: [], index: 0, target: null, waiting: false, timer: null, unlisten: null, seq: 0, done: false };

  async function showPage(step) {
    const tour = TOURS[T.name];
    const page = "page" in step ? step.page : tour.pages[step.chapter];
    if (!page) return;
    if (document.body.dataset.mode !== tour.mode) { $(`#mode-${tour.mode}`).click(); await sleep(300); }
    if (current(page)) return;
    if (tour.mode === "search") SearchUI.go(page);
    else goStep(page);
    await sleep(350);
  }

  function isDone(step) {
    try { return Boolean(step.done && step.done()); } catch { return false; }
  }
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
        <div class="tour-top">
          <label class="tour-chapter"><span class="visually-hidden">Chapter</span><select class="tour-chapters" aria-label="Jump to a chapter"></select></label>
          <span class="tour-turn">Your turn</span>
          <button type="button" class="tour-x" aria-label="End the walkthrough">×</button>
        </div>
        <div class="tour-progress" aria-hidden="true"><span></span></div>
        <p class="tour-count"></p>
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
    $(".tour-alt", layer).addEventListener("click", stop);
    $(".tour-chapters", layer).addEventListener("change", (event) => jump(event.target.value));
    document.addEventListener("keydown", (event) => { if (T.name && event.key === "Escape") stop(); });
    window.addEventListener("resize", () => T.name && position());
  }

  function chaptersOf(name) {
    return Object.keys(TOURS[name].chapters);
  }

  function start(name, chapter = "") {
    closeOffer();
    build();
    T.name = name;
    T.steps = TOURS[name].steps();
    T.steps.forEach((s) => { s.out = Boolean(s.skip && s.skip()); });
    layer.hidden = false;
    document.body.classList.add("tour-on");
    const select = $(".tour-chapters", layer);
    select.replaceChildren(...chaptersOf(name).map((c, i) => {
      const option = document.createElement("option");
      option.value = c;
      option.textContent = `${TOURS[name].name} · ${i + 1}. ${c}`;
      return option;
    }));
    clearInterval(T.timer);
    T.timer = setInterval(() => T.name && position(), 200);
    if (chapter) jump(chapter);
    else go(0, 1);
  }

  async function jump(chapter) {
    const index = T.steps.findIndex((s) => s.chapter === chapter);
    if (index < 0) return;
    const seq = ++T.seq;
    T.target = null;
    lock();
    showMessage(`Setting up “${chapter}”…`, "The tour is loading the sample files and doing the steps before this chapter. This can take a moment.");
    try {
      await TOURS[T.name].chapters[chapter]();
    } catch (error) {
      console.warn("Walkthrough set-up", error);
    }
    if (seq !== T.seq || !T.name) return;
    // Steps before this chapter that set things up are done; leave them out of the count.
    go(index, 1);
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
    let el = null;
    try { el = typeof step.target === "function" ? step.target() : $(step.target); } catch { el = null; }
    return visible(el) ? el : null;
  }

  async function go(index, direction) {
    const seq = ++T.seq;  // a newer go() (a quick second click) takes over from this one
    if (T.unlisten) T.unlisten();
    T.unlisten = null;
    T.waiting = false;
    if (index < 0) index = 0;
    if (index >= T.steps.length) return stop();
    const leaving = T.steps[T.index];
    if (leaving && leaving.after && direction > 0 && T.index !== index) {
      try { leaving.after(); } catch { /* nothing to tidy */ }
    }
    const step = T.steps[index];
    lock();
    if (direction < 0 && leaving && step.chapter && step.chapter !== leaving.chapter) {
      // Back into the chapter before: make sure what it shows is there (after a jump, it may never have run).
      const slow = setTimeout(() => showMessage(`Setting up “${step.chapter}”…`, "The tour is getting the app ready for this chapter. This can take a moment."), 500);
      try { await TOURS[T.name].chapters[step.chapter](); } catch { /* show what we can */ }
      clearTimeout(slow);
      if (seq !== T.seq) return;
    }
    if (step.skip && step.skip()) {
      step.out = true;
      T.index = index;
      return go(index + direction, direction);
    }
    try { await showPage(step); } catch { /* stay where we are */ }
    if (seq !== T.seq) return;
    if (step.prepare) {
      try { await step.prepare(); } catch { /* the step shows what it can */ }
      await sleep(250);
      if (seq !== T.seq) return;
    }
    let target = resolve(step);
    if (step.target && !target) {
      // A part that appears a moment later (after a render) gets a short wait before it is skipped.
      for (let i = 0; i < 12 && !target; i++) {
        await sleep(150);
        if (seq !== T.seq) return;
        target = resolve(step);
      }
      if (!target && (step.click || step.optional === "skip")) {
        step.out = true;
        T.index = index;
        return go(index + direction, direction);
      }
    }
    T.index = index;
    T.target = target;
    // Coming back to a "Your turn" step that is already done: just explain it (clicking again could undo it).
    T.done = Boolean(step.click && isDone(step));
    if (target) {
      // A part taller than the window is shown from its top, below the top bar.
      const tall = target.getBoundingClientRect().height > window.innerHeight * 0.55;
      if (tall) window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - 140, behavior: "smooth" });
      else target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    render(step);
    if (!target && step.target) {
      // Not on the page with these files: still explain it, and say why it can't be shown.
      const note = $(".tour-note", layer);
      note.hidden = false;
      note.textContent = step.missing || "Not showing right now: the sample files don't have any. With your own files it appears here when they do.";
    }
    if (step.click && target && !T.done) listen(step, target);
    setTimeout(position, 380);
    setTimeout(position, 800);
  }

  function lock() {
    if (!layer) return;
    $(".tour-card", layer).classList.add("is-busy");
    $$(".tour-buttons button", layer).forEach((b) => { b.disabled = true; });
  }

  function showMessage(title, text) {
    $(".tour-title", layer).textContent = title;
    $(".tour-text", layer).textContent = text;
    $(".tour-note", layer).hidden = true;
    $(".tour-turn", layer).hidden = true;
    $(".tour-card", layer).classList.add("is-center");
    position();
  }

  function render(step) {
    $$(".tour-buttons button", layer).forEach((b) => { b.disabled = false; });
    const counts = (s) => !s.start && !s.end && !s.out;
    const total = T.steps.filter(counts).length;
    const number = T.steps.slice(0, T.index + 1).filter(counts).length;
    const tour = TOURS[T.name];
    const chapters = chaptersOf(T.name);
    const chapter = step.chapter || (step.end ? chapters[chapters.length - 1] : chapters[0]);
    $(".tour-chapters", layer).value = chapter;
    const inChapter = T.steps.filter((s) => s.chapter === chapter && counts(s));
    const place = inChapter.indexOf(step) + 1;
    $(".tour-count", layer).textContent = step.start || step.end ? tour.name
      : `Chapter ${chapters.indexOf(chapter) + 1} of ${chapters.length} · Step ${place} of ${inChapter.length}`;
    $(".tour-progress span", layer).style.width = `${step.start ? 0 : step.end ? 100 : Math.round((number / Math.max(1, total)) * 100)}%`;
    const turn = step.click && !T.done;
    $(".tour-turn", layer).hidden = !turn;
    $(".tour-title", layer).textContent = step.title;
    $(".tour-text", layer).textContent = step.text;
    const note = $(".tour-note", layer);
    note.textContent = step.note || "";
    note.hidden = !step.note;
    $(".tour-back", layer).hidden = Boolean(step.start);
    const next = $(".tour-next", layer);
    const alt = $(".tour-alt", layer);
    alt.hidden = true;
    if (step.start) {
      next.textContent = "Start";
      alt.hidden = false;
      alt.textContent = "Not now";
    } else if (step.end) {
      next.textContent = step.next ? "Screening walkthrough" : "Finish";
      alt.hidden = !step.next;
      alt.textContent = "Finish";
    } else {
      next.textContent = turn ? "Do it for me" : "Next";
    }
    if (step.click && T.done) {
      note.hidden = false;
      note.textContent = "Done already. Click Next to carry on.";
    }
    const card = $(".tour-card", layer);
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
    const seq = T.seq;
    const deadline = Date.now() + 180000;
    while (T.name && T.seq === seq && Date.now() < deadline) {
      let ok = false;
      try { ok = step.done ? step.done() : true; } catch { ok = false; }
      if (ok) {
        await sleep(450);
        if (T.name && T.seq === seq) go(index + 1, 1);
        return;
      }
      await sleep(250);
    }
    if (T.name && T.seq === seq) {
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
    if (step.click && T.target && !T.done) {
      if (step.auto) step.auto();
      else T.target.click();
      waitFor(step);
      return;
    }
    go(T.index + 1, 1);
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
    let target = T.target && document.contains(T.target) && visible(T.target) ? T.target : null;
    if (!target && step && T.target) target = resolve(step);
    if (target !== T.target) T.target = target;
    if (!target || card.classList.contains("is-center") && !T.target) {
      shades.top.style.cssText = "top:0;left:0;width:100%;height:100%";
      shades.left.style.cssText = shades.right.style.cssText = shades.bottom.style.cssText = "display:none";
      ring.style.display = "none";
      card.style.cssText = "";
      card.classList.add("is-center");
      return;
    }
    card.classList.remove("is-center");
    const r = target.getBoundingClientRect();
    const box = { top: Math.max(0, r.top - pad), left: Math.max(0, r.left - pad), right: Math.min(vw, r.right + pad), bottom: Math.min(vh, r.bottom + pad) };
    shades.top.style.cssText = `top:0;left:0;width:100%;height:${box.top}px`;
    shades.bottom.style.cssText = `top:${box.bottom}px;left:0;width:100%;height:${Math.max(0, vh - box.bottom)}px`;
    shades.left.style.cssText = `top:${box.top}px;left:0;width:${box.left}px;height:${Math.max(0, box.bottom - box.top)}px`;
    shades.right.style.cssText = `top:${box.top}px;left:${box.right}px;width:${Math.max(0, vw - box.right)}px;height:${Math.max(0, box.bottom - box.top)}px`;
    ring.style.cssText = `display:block;top:${box.top}px;left:${box.left}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`;

    const cw = Math.min(380, vw - 24);
    const ch = card.offsetHeight || 240;
    let top;
    let left;
    const middle = (r.top + r.bottom) / 2 - ch / 2;
    if (vh - box.bottom >= ch + 16) { top = box.bottom + 12; left = r.left; }
    else if (vw - box.right >= cw + 16) { top = middle; left = box.right + 12; }
    else if (box.left >= cw + 16) { top = middle; left = box.left - cw - 12; }
    else if (box.top >= ch + 16) { top = box.top - ch - 12; left = r.left; }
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
      <p class="tour-offer-text">A walkthrough shows every part of the portal on sample files, with you clicking through. Start at the beginning or pick a chapter from Walkthrough in the top bar, any time.</p>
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
    const list = $(".menu-pop", menu);
    const make = (cls, html, onclick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.innerHTML = html;
      b.addEventListener("click", () => { menu.open = false; onclick(); });
      return b;
    };
    list.replaceChildren();
    for (const name of ["search", "screening"]) {
      const tour = TOURS[name];
      const head = document.createElement("p");
      head.className = "tour-menu-head";
      head.textContent = tour.name;
      list.append(head,
        make("menu-item", `Whole walkthrough <small>Every part, start to finish. About ${tour.minutes} minutes.</small>`, () => start(name)));
      const chapters = document.createElement("div");
      chapters.className = "tour-menu-chapters";
      chaptersOf(name).forEach((chapter, i) => chapters.append(make("tour-menu-chapter", `${i + 1}. ${chapter}`, () => start(name, chapter))));
      list.append(chapters);
    }
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
  }

  window.PortalTour = { start, stop, offer, chapters: chaptersOf };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wireMenu);
  else wireMenu();
})();
