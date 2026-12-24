/* Effort UI. Talks only to the store in data.js; characters come from characters.js. */
(function () {
  "use strict";

  const D = window.EffortData;
  const Ch = window.EffortCharacters;
  const store = D.createStore();
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const MIN = 60 * 1000;

  const STARTS = [[0, "Now"], [30, "In 30 min"], [60, "In 1 hour"], [120, "In 2 hours"]];
  const DURS = [[5, "5 min"], [30, "30 min"], [60, "1 hour"], [120, "2 hrs"], [180, "3 hrs"]];
  const KINDS = [["join", "Maybe I'll drop in", "👋"], ["like", "Like", "♥"], ["next", "Next time", "↷"]];
  // Simulated answers to your post: some might drop in, everyone answers.
  const ANSWERS = [
    ["Theo", "join", 900], ["Nina", "like", 2000], ["Alex", "next", 3200, "Sounds fun, let me know next time"],
    ["Maya", "join", 4500], ["Sam", "like", 5900], ["Zoe", "next", 7300],
  ];
  const ME_TOO = "Hey, me too";
  let start = 0, dur = D.usuals().dur;
  let sheetId = null, simTimers = [];

  const $ = (id) => document.getElementById(id);
  const board = $("board"), text = $("statusText"), sheet = $("sheet");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const span = (m) => m < 60 ? m + " min" : Math.floor(m / 60) + " hr" + (m % 60 ? " " + (m % 60) + " min" : "");
  const overlaps = (a, b) => a.startAt < b.endAt && b.startAt < a.endAt;
  const isNow = (s, now) => s.startAt <= now;
  const brief = (s) => s.split(" — ")[0];

  function when(s, now) {
    if (!isNow(s, now)) return "at " + clock(s.startAt);
    const left = Math.round((s.endAt - now) / MIN);
    return left <= 1 ? "ending now" : "til " + clock(s.endAt);
  }

  /* ---------- People ---------- */

  const person = (name) => name === "You"
    ? Object.assign({ name }, D.defaultMe, store.load().me)
    : roster().find((r) => r.name === name) || Ch.fromName(name);
  const roster = () => store.live ? store.load().roster : D.roster;

  // Eyes open while their window is open, dozing until it starts.
  function face(who, awake, cls) {
    const p = typeof who === "string" ? person(who) : who;
    return '<span class="face ' + (awake ? "awake " : "doze ") + (cls || "") +
      '" style="--c:' + esc(p.color) + ";--blink:" + (p.name.charCodeAt(0) % 7) * -0.7 + 's" aria-hidden="true">' + Ch.svg(p) + (awake ? "" : "<i>z</i>") + "</span>";
  }

  /* ---------- Composer ---------- */

  function windowNow() {
    const cutoff = D.tonightEnd(Date.now()), s = Date.now() + start * MIN;
    return { startAt: s, endAt: Math.min(s + dur * MIN, cutoff), capped: s + dur * MIN > cutoff };
  }
  function chips(row, opts, sel, set) {
    const cutoff = D.tonightEnd(Date.now());
    row.innerHTML = opts.map(([m, label]) =>
      '<button type="button" data-m="' + m + '" aria-pressed="' + (m === sel) + '"' +
      (row.id === "startRow" && m && Date.now() + m * MIN >= cutoff ? " disabled" : "") + ">" + label + "</button>").join("");
    row.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      set(+b.dataset.m); composer();
      row.querySelector('[data-m="' + b.dataset.m + '"]').focus({ preventScroll: true });
    };
  }
  function composer() {
    if (Date.now() + start * MIN >= D.tonightEnd(Date.now())) start = 0;
    // Only your own last posts, never a wall of suggestions.
    $("presets").innerHTML = D.usuals().list.filter((t) => t !== (store.load().myStatus || {}).text && t !== ME_TOO).slice(0, 2).map((t) =>
      '<button type="button" data-text="' + esc(t) + '" aria-pressed="' + (t === text.value) + '"><span>' + esc(brief(t)) + "</span></button>").join("");
    chips($("startRow"), STARTS, start, (m) => { start = m; });
    chips($("durRow"), DURS, dur, (m) => { dur = m; });
    preview();
  }
  function preview() {
    const w = windowNow();
    $("whenText").textContent = start ? clock(w.startAt) + " to " + clock(w.endAt) : "til " + clock(w.endAt);
  }
  // A past post writes itself into the bar, so you can post it as is or change the words.
  $("presets").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    text.value = b.dataset.text === text.value ? "" : b.dataset.text;
    composer();
    $("presets").querySelector('[data-text="' + CSS.escape(b.dataset.text) + '"]').focus({ preventScroll: true });
  });
  text.addEventListener("input", () => {
    draft();
    $("presets").querySelectorAll("[data-text]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.text === text.value));
  });
  // On an empty board your character says the words while you type them.
  function draft() {
    const d = board.querySelector("[data-draft]");
    if (d) d.textContent = text.value.trim() || "Nobody's posted yet. Be the first.";
  }
  function closeWhen() { $("whenBtn").setAttribute("aria-expanded", "false"); $("whenBody").classList.remove("open"); }
  $("whenBtn").addEventListener("click", () => {
    const open = $("whenBtn").getAttribute("aria-expanded") !== "true";
    $("whenBtn").setAttribute("aria-expanded", open);
    $("whenBody").classList.toggle("open", open);
  });

  // Shared-element morph: what you typed becomes your post on the board.
  function morph(change, from, to) {
    if (RM.matches || !document.startViewTransition) return change();
    const name = (sel, v) => { const el = sel && document.querySelector(sel); if (el) el.style.viewTransitionName = v; };
    name(from, "mine");
    const t = document.startViewTransition(() => { change(); name(from, ""); name(to, "mine"); });
    t.ready.catch(() => {});
    const done = () => { name(from, ""); name(to, ""); };
    t.finished.then(done, done);
  }
  function post(input) {
    const w = windowNow();
    const sent = store.postStatus({ text: input, activity: D.guessActivity(input), startAt: w.startAt, endAt: w.endAt });
    D.remember(input, dur);
    closeWhen(); text.blur();
    morph(() => { text.value = ""; composer(); render(); }, board.querySelector(".draft") ? ".draft .bubble" : ".bar", ".mine .bubble");
    buzz();
    simulate();
    // Once your post is really up, see who's free at the same time.
    Promise.resolve(sent).then(() => setTimeout(showMatch, 600));
  }

  /* ---------- "Hey, me too": free at the same time ---------- */

  // Minutes two posts share from now on. Under ten isn't worth a pop-up.
  const shared = (a, b, now) => (Math.min(a.endAt, b.endAt) - Math.max(a.startAt, b.startAt, now)) / MIN;
  const alsoFree = (state, now) => state.myStatus ? live(state, now).filter((f) => shared(f, state.myStatus, now) >= 9.9)
    .sort((a, b) => isNow(b, now) - isNow(a, now) || b.endAt - a.endAt) : [];
  function another(m) {
    const h = Math.floor(m / 60), r = m % 60, min = r + " minute" + (r === 1 ? "" : "s");
    return m < 60 ? min : (h === 1 ? "hour" : h + " hours") + (r ? " and " + min : "");
  }
  const freeFor = (s, now) => isNow(s, now) ? "free for another " + another(Math.max(1, Math.round((s.endAt - now) / MIN)))
    : "free " + clock(s.startAt) + " to " + clock(s.endAt);
  let met = new Set();
  function showMatch() {
    const state = store.load(), now = Date.now(), all = alsoFree(state, now);
    // Fixing a typo doesn't bring it back; someone new does.
    if (!all.some((f) => !met.has(f.id)) || document.querySelector("dialog[open]")) return;
    met = new Set(all.map((f) => f.id));
    const show = all.slice(0, 3), more = all.length - show.length, one = all.length === 1;
    $("matchFaces").innerHTML = face("You", true) + show.map((f) => face(f.name, isNow(f, now))).join("");
    $("matchLine").innerHTML = one ? "<b>" + esc(all[0].name) + "</b> is " + freeFor(all[0], now) + "."
      : "<b>" + esc(all[0].name) + "</b> and " + (all.length === 2 ? "<b>" + esc(all[1].name) + "</b>" : all.length - 1 + " others") + " are free too.";
    $("matchList").innerHTML = show.map((f) => '<button type="button" data-open="' + esc(f.id) + '" style="--c:' + esc(person(f.name).color) + '">' +
      (one ? "" : "<small><b>" + esc(f.name) + "</b> " + freeFor(f, now) + "</small>") + "<span>" + esc(f.text) + "</span></button>").join("") +
      (more ? "<p>and " + more + " more on the board</p>" : "");
    $("match").showModal(); buzz();
  }
  function meToo() {
    const state = store.load(), now = Date.now();
    $("meTooBtn").hidden = !!state.myStatus || !live(state, now).some((f) => isNow(f, now) && f.endAt - now >= 10 * MIN);
  }
  // Writes it for you. Add your own words, or just post it.
  $("meTooBtn").addEventListener("click", () => {
    text.value = ME_TOO; composer(); draft();
    text.focus(); text.setSelectionRange(ME_TOO.length, ME_TOO.length);
  });
  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = text.value.trim();
    if (!t) { text.focus(); return toast("Write what you're doing first."); }
    const b = $("postBtn").getBoundingClientRect();
    burst({ target: $("postBtn"), clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 });
    post(t);
  });

  function simulate() {
    simTimers.forEach(clearTimeout);
    simTimers = [];
    if (store.live) return;   // real friends answer for themselves
    const s = store.load();
    if (!s.myStatus) return;
    const left = ANSWERS.filter(([n]) => !s.responsesToMe.some((r) => r.name === n));
    simTimers = left.map(([name, kind, ms, note]) => setTimeout(() => {
      if (!store.addSimulatedResponse(name, kind, note)) return;
      render(); if (kind === "like") hearts();
    }, ms));
  }

  /* ---------- Pieces ---------- */

  function answersLine(list, mineKind) {
    const all = (mineKind ? [{ name: "You", kind: mineKind }] : []).concat(list || []);
    const names = (k) => all.filter((r) => r.kind === k).map((r) => esc(r.name)).join(", ");
    return [["join", "Might drop in"], ["like", "♥"], ["next", "Next time"]]
      .filter(([k]) => names(k)).map(([k, l]) => "<span><b>" + l + "</b> " + names(k) + "</span>").join("");
  }
  function overlapText(s, state, now) {
    const m = state.myStatus;
    if (m && overlaps(s, m)) return "both free til " + clock(Math.min(s.endAt, m.endAt));
    const o = live(state, now).find((f) => f.id !== s.id && overlaps(f, s));
    return o ? "same time as " + o.name : "";
  }
  const live = (state, now) => state.friends.filter((f) => f.endAt > now).sort((a, b) => a.startAt - b.startAt);

  function card(s, state, now) {
    const mine = s === state.myStatus, kind = state.myResponses[s.id], ov = mine ? "" : overlapText(s, state, now), list = mine ? state.responsesToMe : s.responses;
    return '<article class="card"><div class="who">' + face(s.name, isNow(s, now)) +
      "<div><h3>" + esc(s.name) + '<span class="pill ' + (isNow(s, now) ? "now" : "later") + '">' + (isNow(s, now) ? "now" : "later") + "</span>" +
      (ov ? '<span class="pill ov">' + esc(ov) + "</span>" : "") + "</h3>" +
      '<p class="say">' + esc(s.text) + '</p><p class="time">' + clock(s.startAt) + " to " + clock(s.endAt) + (isNow(s, now) ? ", " + span(Math.max(1, Math.round((s.endAt - now) / MIN))) + " left" : "") + "</p></div></div>" +
      (mine ? "" : '<div class="resp" role="group" aria-label="Answer ' + esc(s.name) + '">' + KINDS.map(([k, l, i]) =>
        '<button type="button" class="' + k + '" data-answer="' + k + '" data-id="' + esc(s.id) + '" aria-pressed="' + (kind === k) + '">' + (k === "like" ? i + " " : "") + l + "</button>").join("") + "</div>") +
      '<div class="allnotes">' + said(s, list, state).map((r) => "<p>" + face(r.name, true) + "<span><b>" + esc(r.name) + "</b> " + esc(r.note) + "</span></p>").join("") + "</div>" +
      '<p class="ans">' + answersLine(list.filter((r) => !r.note), noteOf(s, state) ? "" : kind) + "</p></article>";
  }
  // One post on the board, answerable right there.

  // What changed since you last looked. New things move for a moment, everything else holds still.
  let known = new Map(), started = false;
  function fresh(key, now, next) {
    const at = known.has(key) ? known.get(key) : started ? now : 0;
    next.set(key, at);
    const age = now - at;
    return age < 800 ? ' style="--age:-' + age + 'ms"' : "";
  }

  // What they're holding, read from their own words.
  const PROPS = {
    gaming: '<path d="M27 34h46q17 0 20 24 3 22-9 24-8 1-17-14H33Q24 83 16 82 4 80 7 58q3-24 20-24Z" fill="#f2f2f4"/><path d="M30 45v16M22 53h16" stroke="#1c1a24" stroke-width="6" stroke-linecap="round"/><circle cx="66" cy="57" r="5" fill="#ff6b12"/><circle cx="76" cy="48" r="5" fill="#2f7cf6"/>',
    watching: '<g fill="#fff3c9"><circle class="pop" cx="50" cy="22" r="11"/><circle cx="32" cy="34" r="13"/><circle cx="68" cy="34" r="13"/><circle cx="50" cy="32" r="14"/></g><path d="M18 40H82L74 94H26Z" fill="#f2f2f4"/><path d="M29 40H41L43 94H33ZM59 40H71L67 94H57Z" fill="#e23b3b"/>',
    food: '<path d="M36 34q-7-9 0-17M52 32q-7-9 0-17M68 34q-7-9 0-17" class="steam" fill="none" stroke="#f2f2f4" stroke-width="5" stroke-linecap="round"/><path d="M8 48H92Q90 88 62 92H38Q10 88 8 48Z" fill="#2f7cf6"/><path d="M8 48H92L91 58H9Z" fill="#f2f2f4"/>',
  };
  const prop = (s) => PROPS[s.activity] ? '<svg class="prop ' + s.activity + '" viewBox="0 0 100 100" aria-hidden="true">' + PROPS[s.activity] + "</svg>" : "";

  // "Next time" with words: they say it under the post. Tap to read them all.
  const noteOf = (s, state) => (state.myNotes || {})[s.id] || "";
  const said = (s, list, state) => list.filter((r) => r.note).concat(noteOf(s, state) ? [{ name: "You", note: noteOf(s, state) }] : []);
  function notes(s, list, state, now, next) {
    const all = said(s, list, state);
    if (!all.length) return "";
    return '<button type="button" class="notes" data-open="' + esc(s.id) + '">' + all.map((r) => {
      const f = fresh(s.name + "|" + s.text + "~" + r.name + r.note, now, next);
      return "<span" + (f ? ' class="in"' + f : "") + ">" + face(r.name, true) + "<span><b>" + esc(r.name) + "</b> " + esc(r.note) + "</span></span>";
    }).join("") + (all.length > 1 ? "<em>+" + (all.length - 1) + "</em>" : "") + "</button>";
  }

  // A character saying their post. Whoever might drop in comes and stands with them.
  function status(s, state, now, next) {
    const mine = s === state.myStatus, on = isNow(s, now), kind = state.myResponses[s.id], id = s.name + "|" + s.text;
    const list = mine ? state.responsesToMe : s.responses;
    const joins = list.filter((r) => r.kind === "join").map((r) => r.name).concat(!mine && kind === "join" ? "You" : []);
    const left = Math.max(0, Math.min(1, (s.endAt - now) / (s.endAt - s.startAt)));
    const isNew = fresh(id, now, next);
    const words = "<b>" + esc(s.name) + "</b><small>" + when(s, now) + '</small><span class="say">' + esc(s.text) + "</span>" +
      (on ? '<i class="fuse' + (s.endAt - now < 15 * MIN ? " low" : "") + '" style="--left:' + left.toFixed(3) + '"></i>' : "");
    return '<article class="status pc' + (mine ? " mine" : "") + (on ? "" : " soon") + (isNew ? " fresh" : "") + '" data-of="' + esc(s.id) + '" style="--c:' + esc(person(s.name).color) + (isNew ? ";" + isNew.slice(8, -1) : "") + '">' +
      '<span class="host">' + face(s.name, on) + (on ? prop(s) : "") + "</span>" +
      (mine ? '<button type="button" class="bubble" data-edit>' + words + "</button>" : '<button type="button" class="bubble" data-open="' + esc(s.id) + '">' + words + "</button>") +
      (joins.length ? '<div class="party">' + joins.map((n) => {
        const f = fresh(id + "+" + n, now, next);
        return "<span" + (f ? ' class="hop"' + f : "") + ">" + face(n, true) + "</span>";
      }).join("") + "<b>" + (joins.length > 1 ? joins.length : "<i>" + esc(joins[0]) + "</i><u>1</u>") + "<i> might drop in</i></b></div>" : "") +
      (mine
        ? '<div class="resp two"><button type="button" data-edit>Change</button><button type="button" data-end>End</button></div>'
        : '<div class="resp" role="group" aria-label="Answer ' + esc(s.name) + '">' + KINDS.map(([k, l, i]) =>
          '<button type="button" class="' + k + '" data-answer="' + k + '" data-id="' + esc(s.id) + '" aria-label="' + l + '" aria-pressed="' + (kind === k) + '"><i>' + i + "</i><span>" + l + "</span></button>").join("") + "</div>") +
      notes(s, list, state, now, next) +
      '<p class="ans">' + answersLine(list.filter((r) => r.kind !== "join" && !r.note), mine || kind === "join" || noteOf(s, state) ? "" : kind) + "</p></article>";
  }

  // Wide but short windows put the dock beside the friends instead of under them.
  const sideways = matchMedia("(min-width:620px) and (max-height:600px)");

  // Height left for friends between the header and the dock.
  function space() {
    return innerHeight - (board.getBoundingClientRect().top + scrollY) - (sideways.matches ? 0 : $("dock").offsetHeight) - 10;
  }

  /* ---------- The board: who's around, and what they said ---------- */

  function posts(friends, state, now, next) {
    const all = (state.myStatus ? [state.myStatus] : []).concat(friends);
    const draw = (list) => list.map((s) => status(s, state, now, next)).join("");
    const later = all.filter((s) => !isNow(s, now));
    return draw(all.filter((s) => isNow(s, now))) + (later.length ? "<h2>Later tonight</h2>" + draw(later) : "");
  }
  // Your other friends, so an empty night still feels like your people.
  function crew(friends, state) {
    // Standing in someone's party counts as being here.
    const party = friends.flatMap((f) => f.responses).concat(state.myStatus ? state.responsesToMe : []).filter((r) => r.kind === "join").map((r) => r.name);
    const rest = roster().filter((r) => !friends.some((f) => f.name === r.name) && !party.includes(r.name));
    if (!rest.length && roster().length) return "";
    return (rest.length ? '<section class="rest"><h2>Everyone else</h2>' : "<section>") + '<div class="crew">' + rest.map((r) => "<span>" + face(r.name, false) + "<em>" + esc(r.name) + "</em></span>").join("") + "</div></section>" +
      (store.live && !roster().length ? '<button type="button" class="seats" data-invite><i></i><i></i><i></i><span>Share your “add me” link</span></button>' : "");
  }

  /* ---------- Render ---------- */

  function lights(friends, state, now, next) {
    const all = friends.concat(state.myStatus ? [state.myStatus] : []);
    const n = Math.max(all.length, 7);
    $("lights").innerHTML = '<svg viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M0 4Q50 52 100 4"/></svg>' +
      Array.from({ length: n }, (_, i) => {
        const s = all[i], x = (i + 0.5) / n;
        return '<i class="' + (s && isNow(s, now) ? "lit" : "") + (s && now - next.get(s.name + "|" + s.text) < 800 ? " new" : "") + '" style="left:' + x * 100 + "%;top:" + (4 + 96 * x * (1 - x)) + "px;--c:" + (s ? esc(person(s.name).color) : "transparent") + ";--w:" + i * -0.6 + 's"></i>';
      }).join("");
  }

  function render(enter) {
    const state = store.load(), now = Date.now();
    if (!store.live && state.myStatus && state.myStatus.endAt <= now) store.clearMyStatus();
    const friends = live(state, now), on = friends.concat(state.myStatus || []).filter((f) => isNow(f, now)).length;
    const focus = document.activeElement && document.activeElement.dataset;
    const key = focus && ["answer", "open"].find((k) => focus[k] !== undefined);
    const selector = key && "[data-" + key + '="' + CSS.escape(focus[key]) + '"]' + (key === "answer" ? '[data-id="' + CSS.escape(focus.id) + '"]' : "");
    $("meBtn").innerHTML = face("You", true);
    $("postBtn").textContent = state.myStatus ? "Swap" : "Post";

    const ends = friends.concat(state.myStatus || []).filter((f) => isNow(f, now)).map((f) => f.endAt);
    $("boardTitle").textContent = on ? on + " around now" + (on > 1 ? ", all here til " + clock(Math.min(...ends)) : "") : friends.length ? friends.length + " on later" : "Quiet so far";
    const any = friends.length || state.myStatus, next = new Map();
    board.innerHTML = (any ? posts(friends, state, now, next) : '<button type="button" class="status draft pc" data-write style="--c:' + esc(person("You").color) + '"><span class="host">' + face("You", true) + '</span><span class="bubble"><span class="say" data-draft></span></span></button>') + crew(friends, state);
    known = next; started = true;
    draft(); lights(friends, state, now, next);
    // Fit everyone on one screen: big scenes, full posts, one-line posts, then a touch smaller.
    board.style.zoom = "";
    for (const size of ["big", "big lean", "", "lean", "slim roomy", "slim", "slim tight"]) { board.className = size; if (board.offsetHeight <= space()) break; }
    const over = board.offsetHeight / space();
    if (over > 1) board.style.zoom = Math.max(0.74, 1 / over);
    if (enter && !RM.matches) board.querySelectorAll(".pc").forEach((c, i) => {
      const r = (a) => (Math.random() * 2 - 1) * a;
      c.style.setProperty("--fx", r(160) + "px"); c.style.setProperty("--fy", 60 + r(120) + "px");
      c.style.setProperty("--fr", r(18) + "deg"); c.style.setProperty("--fd", i * 22 + "ms");
      c.classList.add("fly");
      c.addEventListener("animationend", (e) => { if (e.target === c) c.classList.remove("fly"); });
    });
    if (sheetId) {
      const s = friends.concat(state.myStatus || []).find((f) => f.id === sheetId);
      if (s) $("sheetBody").innerHTML = card(s, state, now) + '<button type="button" class="ghost" data-close>Done</button>';
      else if (sheet.open) sheet.close();
    }
    showBell(); meToo();
    if (selector) {
      const again = (sheet.open ? sheet : board).querySelector(selector);
      if (again) again.focus({ preventScroll: true });
    }
  }

  /* ---------- Taps ---------- */

  const buzz = () => { if (navigator.vibrate) navigator.vibrate(12); };
  // Someone liked your post: hearts rise off your bubble.
  function hearts() {
    const m = board.querySelector(".mine .bubble");
    if (!m || RM.matches || sheet.open) return;
    const b = m.getBoundingClientRect();
    for (let i = 0; i < 6; i++) {
      const d = document.createElement("i");
      d.className = "heart"; d.textContent = "♥";
      d.style.cssText = "left:" + (b.right - 24 - Math.random() * 90) + "px;top:" + (b.top + 10) + "px;--sx:" + (Math.random() * 50 - 25) + "px;--d:" + i * 60 + "ms";
      document.body.appendChild(d); setTimeout(() => d.remove(), 1800);
    }
  }
  function burst(e, color) {
    if (RM.matches) return;
    const b = e.target.closest("button").getBoundingClientRect();
    const x = e.clientX || b.left + b.width / 2, y = e.clientY || b.top + b.height / 2;
    const host = sheet.open ? sheet : document.body;
    for (let i = 0; i < 14; i++) {
      const d = document.createElement("i"), a = (i / 14) * 6.283, v = 40 + Math.random() * 44;
      d.className = "spark";
      d.style.cssText = "left:" + x + "px;top:" + y + "px;background:" + (color || "var(--ac)") + ";--sx:" + Math.cos(a) * v + "px;--sy:" + Math.sin(a) * v + "px";
      host.appendChild(d); setTimeout(() => d.remove(), 1500);
    }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) { if (e.target.nodeName === "DIALOG" && e.target.id !== "join") e.target.close(); return; }
    const d = b.dataset;
    if (d.answer) {
      const same = store.load().myResponses[d.id] === d.answer;
      store.respond(d.id, same ? null : d.answer);
      if (!same) buzz();
      if (!same && d.answer !== "next") burst(e, d.answer === "join" ? "var(--join)" : "var(--like)");
      render();
      const again = document.querySelector((sheet.open ? "#sheet " : "#board ") + '[data-id="' + CSS.escape(d.id) + '"][data-answer="' + d.answer + '"]');
      if (again && !same && !RM.matches) again.classList.add("pressed");
      if (!same && d.answer === "next") askNote(d.id);
    } else if (d.open) { if ($("match").open) $("match").close(); sheetId = d.open; render(); sheet.showModal(); }
    else if (d.close !== undefined) b.closest("dialog").close();
    else if (d.edit !== undefined) { text.value = store.load().myStatus.text; composer(); text.focus(); text.select(); }
    else if (d.bell !== undefined) bell();
    else if (d.write !== undefined) text.focus();
    else if (d.invite !== undefined) invite();
    else if (d.copy) copy(store.secret(), "Private code copied. Keep it somewhere safe.");
    else if (d.remove) twice(b, "Tap again", () => store.unfriend(d.remove).then((r) => { if (r && r.ok) toast("Removed. They won't be told."); }));
    else if (d.end !== undefined) {
      simTimers.forEach(clearTimeout);
      store.clearMyStatus();
      morph(() => { composer(); render(); }, ".mine .bubble", ".bar");
      toast("Ended. Nothing lingers.");
    } else if (d.me !== undefined) { drawPicker(); if (store.live) drawFriends(); $("you").showModal(); }
    else if (d.part) {
      const me = person("You"), box = b.closest("dialog");
      store.setMe(Object.assign({ shape: me.shape, extra: me.extra, color: me.color }, { [d.part]: d.v }));
      drawPicker(); render();
      box.querySelector('[data-part="' + d.part + '"][data-v="' + d.v + '"]').focus({ preventScroll: true });
    }
  });
  sheet.addEventListener("close", () => { sheetId = null; });

  /* ---------- "Next time", with a few words ---------- */

  let noteId = null;
  function askNote(id) {
    const s = store.load().friends.find((f) => f.id === id);
    if (!s) return;
    if (sheet.open) sheet.close();
    noteId = id;
    $("noteTitle").textContent = "Next time with " + s.name;
    $("noteHost").innerHTML = face(s.name, true) + "<p>" + esc(s.text) + "</p>";
    $("noteText").value = "";
    $("note").showModal();
  }
  const sendNote = (words) => {
    // Their post may have ended while you were typing.
    if (words && live(store.load(), Date.now()).some((f) => f.id === noteId)) { store.respond(noteId, "next", words); buzz(); }
    else if (words) toast("That post just ended.");
    $("note").close(); render();
  };
  $("noteForm").addEventListener("submit", (e) => { e.preventDefault(); sendNote($("noteText").value.trim()); });
  $("noteQuick").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) sendNote(b.textContent); });

  /* ---------- Notifications ---------- */

  function showBell() {
    const p = store.live && store.joined() ? store.pings() : "none", ready = !!store.load().pushKey;
    $("bellBtn").hidden = !ready || p === "none" || p === "on";
    if ($("pingBtn")) { $("pingBtn").hidden = !ready || p === "none"; $("pingBtn").textContent = p === "on" ? "Turn off notifications" : "Turn on notifications"; }
  }
  async function bell() {
    const p = store.pings();
    if (p === "homescreen" || p === "blocked") return openSetup();
    const all = [$("bellBtn"), $("pingBtn"), $("setupGo")];
    all.forEach((b) => { b.disabled = true; });
    try {
      if (p === "on") { await store.pingsOff(); toast("Notifications are off."); }
      else if (await store.pingsOn()) { buzz(); toast("You'll hear when friends are around."); }
      else toast("No problem. The bell is here if you change your mind.");
    } catch (e) { toast("That didn't work. Check your connection and try again."); }
    all.forEach((b) => { b.disabled = false; });
    showBell();
    if ($("setup").open) { if (store.pings() === "on") $("setup").close(); else openSetup(); }
  }

  // How to get notifications, for the phone in their hand first. The other phone is one tap away.
  const SHARE = '<svg class="glyph" viewBox="0 0 24 24" role="img" aria-label="square with an arrow"><path d="M12 15V3m-4 4 4-4 4 4M7 10H5v11h14V10h-2"/></svg>';
  let phone = "android", asked = false;
  function steps() {
    const p = store.pings(), here = phone === (store.ios() ? "iphone" : "android"), code = hashCode();
    const inApp = here && phone === "iphone" && navigator.standalone, ready = here && p === "off" && store.joined();
    let list, hint = "";
    if (here && p === "blocked") {
      list = phone === "iphone" ? ["Open your iPhone's <b>Settings</b>, then <b>Notifications</b>.", "Find <b>Effort</b> and turn on <b>Allow Notifications</b>."]
        : ["Tap the icon left of the web address.", "Tap <b>Permissions</b>, then turn on <b>Notifications</b>.", "Come back here and tap the bell."];
      hint = "Notifications are blocked for Effort right now.";
    } else if (phone === "iphone" && !inApp) {
      list = ["In Safari, tap Share " + SHARE + ". Don't see it? Tap <b>•••</b> first.", "Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.",
        "Open Effort from your home screen. " + (store.joined() && here ? "Tap <b>Been here before?</b> and paste your private code: <button type=\"button\" class=\"code\" data-copy=\"secret\">" + esc(showCode(store.secret())) + "</button>"
          : "Pick your alias and enter " + (code ? "code <b class=\"code\">" + esc(showCode(code)) + "</b>." : "your friend's code.")),
        "Tap <b>Turn on notifications</b>, then <b>Allow</b>."];
      hint = here ? "Opened this inside another app? Open the link in Safari first." : "";
    } else if (here && p === "none") {
      list = ["Open this link in <b>Chrome</b>. This browser can't show notifications.", "Tap <b>Turn on notifications</b>, then <b>Allow</b>."];
    } else {
      list = ["Tap <b>Turn on notifications</b>" + (ready ? " below." : "."), "Your phone asks if it's OK. Tap <b>Allow</b>."];
      hint = here ? "" : "Open your friend's link in Chrome.";
    }
    $("steps").innerHTML = list.map((t) => "<li><span>" + t + "</span></li>").join("");
    $("setupHint").textContent = hint;
    $("setupGo").hidden = !ready;
    $("setupSkip").textContent = here && p === "homescreen" && !store.joined() ? "Skip, just use it here" : ready ? "Not now" : "Got it";
    document.querySelectorAll("[data-phone]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.phone === phone));
  }
  function openSetup() {
    phone = store.ios() ? "iphone" : "android"; asked = true;
    const who = Object.assign(Ch.fromName("Maya"), { name: "A friend" });   // a sample, never a real person's name
    $("peek").innerHTML = face(who, true) + "<span><b>" + esc(who.name) + "</b>Halo, need two</span><small>now</small>";
    steps();
    if ($("you").open) $("you").close();
    if (!$("setup").open) $("setup").showModal();
  }
  // Shown when they open Effort, at most once a day, until notifications are on.
  function offerSetup() {
    if (asked || !store.live || document.querySelector("dialog[open]:not(#join)")) return;
    const p = store.pings(), touch = navigator.maxTouchPoints > 0;
    if (store.joined() ? !(p === "homescreen" || p === "off" && store.load().pushKey || p === "none" && touch) : p !== "homescreen") return;
    let last = 0;
    try { last = +localStorage.getItem("effort.setup") || 0; } catch (e) { /* ask again next time */ }
    if (Date.now() - last > 20 * 60 * MIN) openSetup();
  }
  if (store.live) {
    $("setupGo").addEventListener("click", bell);
    $("setup").querySelector(".phones").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { phone = b.dataset.phone; steps(); } });
    $("setup").addEventListener("close", () => {
      try { localStorage.setItem("effort.setup", Date.now()); } catch (e) { /* private window */ }
      if ($("join").open) $("joinName").focus();
    });
  }

  /* ---------- Your character ---------- */

  // Every choice is shown on your own character, so you see it before you pick it.
  function drawPicker() {
    const me = person("You");
    const set = (part, label, list) => '<h3>' + label + '</h3><div class="opts" role="group" aria-label="' + label + '">' + list.map(([v, name]) =>
      '<button type="button" data-part="' + part + '" data-v="' + v + '" aria-label="' + name + '" aria-pressed="' + (me[part] === v) + '">' +
      face(Object.assign({}, me, { [part]: v }), true) + "</button>").join("") + "</div>";
    const from = (o) => Object.keys(o).map((k) => [k, o[k].label]);
    const html = set("shape", "Shape", from(Ch.SHAPES)) + set("extra", "Extra", from(Ch.EXTRAS)) + set("color", "Color", Ch.COLORS);
    document.querySelectorAll(".mebig").forEach((el) => { el.innerHTML = face("You", true); });
    document.querySelectorAll(".picker").forEach((el) => { el.innerHTML = html; });
  }

  /* ---------- Friends ---------- */

  const showCode = (c) => c.replace(/(.{4})(?=.)/g, "$1-");
  const bare = (c) => c.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const hashCode = () => bare((location.hash.match(/join=([\w-]+)/) || [])[1] || "");
  const copy = (words, done) => navigator.clipboard.writeText(words).then(() => toast(done), () => toast("Couldn't copy it. Press and hold to copy."));
  // For things you can't take back: the first tap asks, the second does it.
  const twice = (b, ask, go) => {
    if (b.dataset.sure) { delete b.dataset.sure; return go(); }
    const was = b.textContent; b.dataset.sure = 1; b.textContent = ask;
    setTimeout(() => { delete b.dataset.sure; b.textContent = was; }, 4000);
  };
  function invite() {
    const link = location.origin + location.pathname + "#join=" + store.code();
    const words = "Add me on Effort. It shows when I'm free, so you know when to call or hop on. No group chat, and you don't have to answer. My code: " + showCode(store.code());
    if (navigator.share) navigator.share({ title: "Effort", text: words, url: link }).catch(() => {});
    else copy(words + " " + link, "“Add me” link copied. Paste it to a friend.");
  }
  function drawFriends() {
    const list = roster();
    $("friendsTitle").textContent = "Friends (" + list.length + ")";
    if (!$("friendList").querySelector("[data-sure]")) $("friendList").innerHTML = list.map((r) => '<div class="friend">' + face(r, true) + "<b>" + esc(r.name) + '</b><button type="button" class="ghost" data-remove="' + esc(r.id) + '" aria-label="Remove ' + esc(r.name) + '">Remove</button></div>').join("");
    document.querySelector("#more .code").textContent = showCode(store.secret());
  }

  const WHY = {
    code: "That code doesn't work. Check it with your friend.",
    secret: "That private code doesn't match. Check it and try again.",
    name: "Use an alias up to 14 letters.",
    self: "That's your own link. Send it to a friend.",
    already: "You're already friends.",
    full: "Their friends list is full.", mefull: "Your friends list is full. Remove someone first.",
    net: "Couldn't connect. Check your connection and try again.",
  };
  // Someone's link, when you're already here: ask first, then add.
  let addCode = "";
  async function offerAdd(code) {
    history.replaceState(null, "", location.pathname);
    let d;
    try { d = await store.peek(code); } catch (e) { return toast(WHY.net); }
    if (!d.ok || d.already) return toast(WHY[d.ok ? d.already : d.reason]);
    document.querySelectorAll("dialog[open]").forEach((x) => x.close());
    addCode = code;
    $("addFaces").innerHTML = face("You", true) + face(d.who, true);
    $("addTitle").textContent = "Add " + d.who.name + "?";
    $("addBtn").disabled = false;
    $("add").showModal();
  }
  if (store.live) {
    $("addBtn").addEventListener("click", async () => {
      $("addBtn").disabled = true;
      const d = await store.friend(addCode);
      $("addBtn").disabled = false;
      if (!d) return;
      $("add").close();
      if (d.ok) buzz(); else toast(WHY[d.reason]);
    });
    $("addForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const c = bare($("addCode").value);
      if (c) { $("addCode").value = ""; offerAdd(c); }
    });
    $("linkBtn").addEventListener("click", () => twice($("linkBtn"), "Tap again. Your old link stops working", () =>
      store.newLink().then((d) => { if (d && d.ok) toast("New link ready. Your friends stay."); })));
    $("leaveBtn").addEventListener("click", () => twice($("leaveBtn"), "Tap again to delete everything", () => store.leave()));
    window.addEventListener("hashchange", () => { if (hashCode()) { if (store.joined()) offerAdd(hashCode()); else askToJoin(); } });
  }

  // First time here, through a friend's link. Or back on a new phone.
  let back = false;
  function joinMode(b) {
    back = b;
    const c = hashCode();
    $("joinTitle").textContent = b ? "Welcome back" : "You belong here";
    $("joinSub").textContent = b ? (store.ios() && !navigator.standalone && c ? "Effort already on your home screen? Open it there and add code " + showCode(c) + " under Friends." : "Your private code is under More on your other phone.") : "Say when you're free. See when they are.";
    $("joinName").hidden = b; $("join").querySelector(".picker").hidden = b;
    $("joinCode").hidden = !b && !!c; $("joinCode").value = b ? "" : showCode(c);
    $("joinCode").placeholder = b ? "Your private code" : "A friend's code";
    $("joinCode").setAttribute("aria-label", $("joinCode").placeholder);
    $("joinBtn").textContent = b ? "Get back in" : "I'm in";
    $("joinBack").textContent = b ? "I'm new here" : "Been here before?";
    $("joinOops").textContent = "";
    $(b ? "joinCode" : "joinName").focus();
    if (!b && c) store.peek(c).then((d) => {
      if (back || c !== hashCode()) return;
      if (d.ok) $("joinTitle").textContent = "Be friends with " + d.who.name;
      else { $("joinOops").textContent = "That link doesn't work anymore. Ask your friend for a new one."; $("joinCode").hidden = false; }
    }, () => {});
  }
  function askToJoin() {
    // Start everyone as someone different, so new friends don't all look alike.
    const any = (list) => list[Math.floor(Math.random() * list.length)];
    if (!store.load().me) store.setMe({ shape: any(Object.keys(Ch.SHAPES)), extra: any(Object.keys(Ch.EXTRAS)), color: any(Ch.COLORS)[0] });
    drawPicker();
    document.querySelectorAll("dialog[open]").forEach((d) => { if (d.id !== "join") d.close(); });
    if (!$("join").open) $("join").showModal();
    joinMode(false); offerSetup();
  }
  $("joinBack").addEventListener("click", () => joinMode(!back));
  ["joinName", "joinCode"].forEach((id) => $(id).addEventListener("input", () => { $("joinOops").textContent = ""; }));
  $("join").addEventListener("cancel", (e) => e.preventDefault());
  $("join").addEventListener("close", () => { if (!store.joined()) $("join").showModal(); });
  $("joinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("joinName").value.trim(), code = bare($("joinCode").value), was = back;
    if (!was && !name) { $("joinOops").textContent = "Pick an alias."; return; }
    if (!code) { $("joinOops").textContent = was ? "Enter your private code." : "Add your friend's code."; return; }
    $("joinBtn").disabled = true;
    let why;
    try { why = was ? await store.back(code) : await store.join(code, name); } catch (err) { why = "net"; }
    $("joinBtn").disabled = false;
    if (why) {
      $("joinOops").textContent = WHY[why];
      if (why === "code") $("joinCode").hidden = false;
      return;
    }
    const link = hashCode();
    history.replaceState(null, "", location.pathname);
    $("join").close(); render(true);
    if (was && link) offerAdd(link); else offerSetup();
  });
  if (store.live) {
    store.onTrouble = toast;
    store.onChange = (before) => {
      if (!store.joined()) return askToJoin();
      if ($("you").open) drawFriends();
      const old = before ? before.responsesToMe : [], fresh = store.load().responsesToMe.find((r) => !old.some((o) => o.name === r.name));
      render(); if (fresh && fresh.kind === "like") hearts();
      // Already on the board when a friend turns up: a quick word, not a pop-up.
      const seen = before ? before.friends.map((f) => f.name + f.text) : null, now = Date.now();
      const hey = seen && alsoFree(store.load(), now).find((f) => !met.has(f.id) && !seen.includes(f.name + f.text));
      if (hey && before.myStatus && before.myStatus.id !== "new") { met.add(hey.id); toast("Hey, me too! " + hey.name + " is " + freeFor(hey, now) + ".", 6500); }
      // Someone tapped your link, or you tapped theirs.
      if (before && before.myName) {
        const had = before.roster.map((r) => r.id), added = roster().filter((r) => !had.includes(r.id));
        if (added.length && had.every(Boolean)) toast(added[0].name + (added.length > 1 ? " and " + (added.length - 1) + " more are your friends now." : " is your friend now.") , 5000);
      }
      offerSetup();
    };
  }
  document.querySelectorAll(store.live ? "[data-demo]" : "[data-live]").forEach((el) => el.remove());

  let toastTimer;
  function toast(msg, ms) {
    const t = $("toast"), box = [...document.querySelectorAll("dialog[open]")].pop();
    (box || document.body).append(t);   // an open sheet covers everything outside it
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, ms || 3200);
  }

  /* ---------- Install, reset, tick, offline ---------- */

  let install = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; $("installBtn").hidden = false; });
  $("installBtn").addEventListener("click", () => {
    if (!install) return;
    install.prompt();
    install.userChoice.then(() => { install = null; $("installBtn").hidden = true; });
  });
  window.addEventListener("appinstalled", () => { $("installBtn").hidden = true; toast("Effort is on your home screen. You belong here."); });
  if ($("resetBtn")) $("resetBtn").addEventListener("click", () => {
    $("you").close(); simTimers.forEach(clearTimeout); store.reset(); render(true);
    scrollTo({ top: 0, behavior: RM.matches ? "auto" : "smooth" });
  });
  setInterval(() => { render(); preview(); }, 30 * 1000);
  // Refit when the window or dock changes size, but not while someone is choosing a time or typing.
  let fitTimer, fitted = 0;
  const refit = () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      if (document.querySelector(".fold.open") || document.activeElement === text || Math.abs(space() - fitted) < 3) return;
      fitted = space(); render();
    }, 90);
  };
  window.addEventListener("resize", refit);
  new ResizeObserver(() => { document.body.style.setProperty("--dock", $("dock").offsetHeight + "px"); refit(); }).observe($("dock"));
  if ("serviceWorker" in navigator) window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* plain http or file: fine */ });
  });

  composer(); render(true); simulate();
  if (store.live) {
    if (!store.joined()) askToJoin(); else if (hashCode()) offerAdd(hashCode()); else offerSetup();
    store.start();
  }
  if (document.fonts) document.fonts.ready.then(() => render());
})();
