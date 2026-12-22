/* Effort UI. Talks only to the store in data.js; characters come from characters.js. */
(function () {
  "use strict";

  const D = window.EffortData;
  const Ch = window.EffortCharacters;
  const store = D.createStore();
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const MIN = 60 * 1000;

  const PRESETS = [
    { a: "gaming", short: "Minecraft", text: "Playing Minecraft — hop on" },
    { a: "gaming", short: "Halo", text: "Playing Halo — party's open" },
    { a: "around", short: "Hang out", text: "Free to hang" },
    { a: "food", short: "Food", text: "Grabbing food, then around" },
    { a: "around", short: "Anything", text: "Around, up for anything" },
    { a: "watching", short: "Watching", text: "Watching something, door's open" },
  ];
  const STARTS = [[0, "Now"], [30, "In 30 min"], [60, "In 1 hour"], [120, "In 2 hours"]];
  const DURS = [[5, "5 min"], [30, "30 min"], [60, "1 hour"], [120, "2 hrs"], [180, "3 hrs"]];
  const KINDS = [["join", "Join"], ["like", "♥ Like"], ["next", "Next time"]];
  const GROUPS = [["gaming", "Gaming"], ["around", "Around"], ["food", "Food"], ["watching", "Watching"]];
  // Simulated answers to your post: a few join, everyone answers.
  const ANSWERS = [
    ["Theo", "join", 900], ["Nina", "like", 2000], ["Alex", "next", 3200],
    ["Maya", "join", 4500], ["Sam", "like", 5900], ["Zoe", "next", 7300],
  ];
  let start = 0, dur = D.usuals().dur, tab = "tonight", editing = false, allPicks = false;
  let sheetId = null, justAnswered = null, simTimers = [];

  const $ = (id) => document.getElementById(id);
  const board = $("board"), text = $("statusText"), sheet = $("sheet");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const span = (m) => m < 60 ? m + " min" : Math.floor(m / 60) + " hr" + (m % 60 ? " " + (m % 60) + " min" : "");
  const overlaps = (a, b) => a.startAt < b.endAt && b.startAt < a.endAt;
  const isNow = (s, now) => s.startAt <= now;
  const brief = (s) => s.split(" — ")[0];
  const act = (s) => s.activity || D.guessActivity(s.text);

  function when(s, now) {
    if (!isNow(s, now)) return "at " + clock(s.startAt);
    const left = Math.round((s.endAt - now) / MIN);
    return left <= 1 ? "ending now" : span(left) + " left";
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

  // First time: every pick. After you've used some: one short row of yours, and More.
  function picks() {
    const used = D.usuals().list.map((t) => PRESETS.find((p) => p.text === t) || { short: t, text: t });
    const mine = used.concat(PRESETS.filter((p) => !used.includes(p))).slice(0, 3);
    if (!used.length && innerHeight >= 640) return [PRESETS, ""];
    return allPicks ? [PRESETS.concat(used.filter((p) => !p.a).slice(0, 1)), "Less"] : [mine, "More"];
  }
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
    const [list, more] = picks();
    $("presets").className = "presets" + (more ? "" : " all");
    $("presets").innerHTML = list.map((p) => '<button type="button" data-text="' + esc(p.text) + '" aria-pressed="' + (p.text === text.value) + '"><span>' + esc(p.short) + "</span></button>").join("") +
      (more ? '<button type="button" class="more" data-more aria-expanded="' + allPicks + '">' + more + "</button>" : "");
    chips($("startRow"), STARTS, start, (m) => { start = m; });
    chips($("durRow"), DURS, dur, (m) => { dur = m; });
    preview();
  }
  function preview() {
    const w = windowNow();
    $("whenText").textContent = start ? clock(w.startAt) + " to " + clock(w.endAt) : "til " + clock(w.endAt);
  }
  // A pick writes itself into the bar, so you can post it as is or change the words.
  $("presets").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.more !== undefined) allPicks = !allPicks;
    else text.value = b.dataset.text === text.value ? "" : b.dataset.text;
    composer();
    const again = b.dataset.more !== undefined ? "[data-more]" : '[data-text="' + CSS.escape(b.dataset.text) + '"]';
    $("presets").querySelector(again).focus({ preventScroll: true });
  });
  text.addEventListener("input", () => {
    $("presets").querySelectorAll("[data-text]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.text === text.value));
  });
  $("cancelBtn").addEventListener("click", () => morph(() => { editing = false; text.value = ""; closeWhen(); render(); composer(); }));
  function closeWhen() { $("whenBtn").setAttribute("aria-expanded", "false"); $("whenBody").classList.remove("open"); }
  $("whenBtn").addEventListener("click", () => {
    const open = $("whenBtn").getAttribute("aria-expanded") !== "true";
    $("whenBtn").setAttribute("aria-expanded", open);
    $("whenBody").classList.toggle("open", open);
  });

  // Shared-element morph: the question box becomes your status card.
  function morph(change) {
    if (RM.matches || !document.startViewTransition) return change();
    const t = document.startViewTransition(change);
    [t.ready, t.finished].forEach((p) => p.catch(() => {}));
  }
  function post(input) {
    const w = windowNow();
    editing = allPicks = false; justAnswered = null;
    store.postStatus({ text: input.text, activity: input.activity, startAt: w.startAt, endAt: w.endAt });
    D.remember(input.text, dur);
    closeWhen(); text.blur();
    morph(() => { text.value = ""; composer(); render(); });
    simulate();
  }
  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = text.value.trim();
    if (!t) { text.focus(); return toast("Write something or tap a pick."); }
    const b = $("postBtn").getBoundingClientRect();
    burst({ target: $("postBtn"), clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 });
    const p = PRESETS.find((x) => x.text === t);
    post({ text: t, activity: p ? p.a : D.guessActivity(t) });
  });

  function simulate() {
    simTimers.forEach(clearTimeout);
    simTimers = [];
    if (store.live) return;   // real friends answer for themselves
    const s = store.load();
    if (!s.myStatus) return;
    const left = ANSWERS.filter(([n]) => !s.responsesToMe.some((r) => r.name === n));
    simTimers = left.map(([name, kind, ms]) => setTimeout(() => {
      if (!store.addSimulatedResponse(name, kind)) return;
      justAnswered = name; render(); justAnswered = null;
    }, ms));
  }

  /* ---------- Pieces ---------- */

  function answersLine(list, mineKind) {
    const all = (mineKind ? [{ name: "You", kind: mineKind }] : []).concat(list || []);
    const names = (k) => all.filter((r) => r.kind === k).map((r) => esc(r.name)).join(", ");
    return [["join", "Joining"], ["like", "♥"], ["next", "Next time"]]
      .filter(([k]) => names(k)).map(([k, l]) => "<span><b>" + l + "</b> " + names(k) + "</span>").join("");
  }
  function overlapText(s, state, now) {
    const m = state.myStatus;
    if (m && overlaps(s, m)) return "overlaps yours til " + clock(Math.min(s.endAt, m.endAt));
    const o = live(state, now).find((f) => f.id !== s.id && overlaps(f, s));
    return o ? "overlaps " + o.name : "";
  }
  const live = (state, now) => state.friends.filter((f) => f.endAt > now).sort((a, b) => a.startAt - b.startAt);

  function card(s, state, now) {
    const kind = state.myResponses[s.id], ov = overlapText(s, state, now);
    return '<article class="card"><div class="who">' + face(s.name, isNow(s, now)) +
      "<div><h3>" + esc(s.name) + '<span class="pill ' + (isNow(s, now) ? "now" : "later") + '">' + (isNow(s, now) ? "now" : "later") + "</span>" +
      (ov ? '<span class="pill ov">' + esc(ov) + "</span>" : "") + "</h3>" +
      '<p class="say">' + esc(s.text) + '</p><p class="time">' + clock(s.startAt) + " to " + clock(s.endAt) + ", " + when(s, now) + "</p></div></div>" +
      '<div class="resp" role="group" aria-label="Answer ' + esc(s.name) + '">' + KINDS.map(([k, l]) =>
        '<button type="button" class="' + k + '" data-answer="' + k + '" data-id="' + esc(s.id) + '" aria-pressed="' + (kind === k) + '">' + l + "</button>").join("") +
      '</div><p class="ans">' + answersLine(s.responses, kind) + "</p></article>";
  }
  function group(title, note, list, state, now, cls) {
    return '<section class="card pc group ' + cls + '"><h3>' + esc(title) + (note ? "<small>" + esc(note) + "</small>" : "") + '</h3><div class="tiles">' +
      list.map((s) => {
        const mine = s === state.myStatus;
        return '<button type="button" class="tile" ' + (mine ? "data-me" : 'data-open="' + esc(s.id) + '"') + ">" + face(s.name, isNow(s, now)) +
          "<b>" + esc(s.name) + mark(s, state) + "</b><span>" + esc(brief(s.text)) + "</span><small>" + when(s, now) + "</small></button>";
      }).join("") + "</div></section>";
  }

  // Wide but short windows put the dock beside the friends instead of under them.
  const sideways = matchMedia("(min-width:620px) and (max-height:600px)");

  // Height left for friends between the header and the dock.
  function space() {
    return innerHeight - (board.getBoundingClientRect().top + scrollY) - (sideways.matches ? 0 : $("dock").offsetHeight) - 10;
  }

  /* ---------- Tonight and Frequent ---------- */

  function mark(s, state) {
    const k = state.myResponses[s.id];
    return k ? '<i class="mark ' + k + '">' + (k === "join" ? "✓" : k === "like" ? "♥" : "↷") + "</i>" : "";
  }

  // Clusters: people whose windows meet, whatever they are doing (mock-up B).
  function clusters(friends, state, now) {
    const all = (state.myStatus ? [state.myStatus] : []).concat(friends);
    const on = all.filter((s) => isNow(s, now)), later = all.filter((s) => !isNow(s, now));
    const alone = on.length === 1 ? on.slice() : [];
    let html = on.length > 1 ? group("On together now", "til " + clock(Math.min(...on.map((s) => s.endAt))), on, state, now, "glow") : "";
    later.forEach((s) => {
      const shared = (o) => Math.min(o.endAt, s.endAt) - Math.max(o.startAt, s.startAt);
      const o = all.filter((x) => x !== s && overlaps(x, s)).sort((a, b) => (b === state.myStatus) - (a === state.myStatus) || shared(b) - shared(a))[0];
      if (!o) return alone.push(s);
      html += group("From " + clock(Math.max(o.startAt, s.startAt)), "", [o, s], state, now, "half");
    });
    if (alone.length) html += group("Also tonight", "", alone, state, now, alone.length < 3 ? "half" : "");
    return html;
  }

  // Frequent: grouped by what the group does most (mock-up A).
  function frequent(friends, state, now) {
    const all = (state.myStatus ? [state.myStatus] : []).concat(friends);
    return GROUPS.map(([k, label]) => {
      const g = all.filter((s) => act(s) === k), on = g.filter((s) => isNow(s, now));
      if (!g.length) return "";
      return group(label, on.length > 1 ? "together til " + clock(Math.min(...on.map((s) => s.endAt))) : on.length ? "1 on now" : "", g, state, now, (on.length > 1 ? "glow " : "") + (g.length < 3 ? "half" : ""));
    }).join("");
  }

  // Quiet night: the group's usual starts, then the group itself (decision Q5).
  function quiet() {
    return '<div class="quiet"><div class="starts">' + PRESETS.map((p, i) =>
      '<button type="button" class="pc" data-quick="' + i + '"><b>' + esc(p.short) + "</b><span>Post it, 1 hour</span></button>").join("") +
      '</div><div class="crew">' + roster().map((r) => "<span>" + face(r.name, false) + esc(r.name) + "</span>").join("") + "</div>" +
      (store.live && !roster().length ? '<button type="button" class="post invite" data-invite>Invite friends</button>' : "") + "</div>";
  }

  /* ---------- Render ---------- */

  function lights(friends, state, now) {
    const all = friends.concat(state.myStatus ? [state.myStatus] : []);
    const n = Math.max(all.length, 7);
    $("lights").innerHTML = '<svg viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M0 4Q50 52 100 4"/></svg>' +
      Array.from({ length: n }, (_, i) => {
        const s = all[i], x = (i + 0.5) / n;
        return '<i class="' + (s && isNow(s, now) ? "lit" : "") + '" style="left:' + x * 100 + "%;top:" + (4 + 96 * x * (1 - x)) + "px;--c:" + (s ? esc(person(s.name).color) : "transparent") + ";--w:" + i * -0.6 + 's"></i>';
      }).join("");
  }

  function mine(state, now) {
    const m = state.myStatus;
    $("composer").hidden = !!m && !editing;
    $("postBtn").textContent = m ? "Swap" : "Post";
    $("askTitle").textContent = m ? "Change it" : "What are you doing?";
    $("cancelBtn").hidden = !m;
    if (!m || editing) { $("mine").innerHTML = ""; return; }
    const joins = state.responsesToMe.filter((r) => r.kind === "join");
    $("mine").innerHTML = '<div class="now"><div><h2>' + esc(brief(m.text)) + "</h2><p>" + (isNow(m, now) ? "Until " + clock(m.endAt) + ", " + when(m, now) : clock(m.startAt) + " to " + clock(m.endAt)) + "</p></div>" +
      '<button type="button" class="ghost" data-edit>Change</button><button type="button" class="ghost" data-end>End</button></div>' +
      '<div class="party">' + face("You", true) + joins.map((r) => face(r.name, true, r.name === justAnswered ? "hop" : "")).join("") +
      '<div><b class="' + (joins.some((r) => r.name === justAnswered) ? "swap" : "") + '">' + (joins.length ? "Party of " + (joins.length + 1) : "Your party starts here") + "</b>" +
      '<p class="ans">' + answersLine(state.responsesToMe.filter((r) => r.kind !== "join")) + "</p></div></div>";
  }

  function render(enter) {
    const state = store.load(), now = Date.now();
    if (!store.live && state.myStatus && state.myStatus.endAt <= now) store.clearMyStatus();
    if (!state.myStatus) editing = false;
    const friends = live(state, now), on = friends.filter((f) => isNow(f, now)).length;
    const focus = document.activeElement && document.activeElement.dataset;
    const key = focus && ["answer", "open", "quick"].find((k) => focus[k] !== undefined);
    const selector = key && "[data-" + key + '="' + CSS.escape(focus[key]) + '"]' + (key === "answer" ? '[data-id="' + CSS.escape(focus.id) + '"]' : "");
    $("meBtn").innerHTML = face("You", true);
    lights(friends, state, now);
    mine(state, now);

    const layout = tab === "frequent" ? "frequent" : "clusters";
    $("boardTitle").textContent = !friends.length ? "Quiet so far" : on ? on + " around now" : friends.length + " on later";
    board.className = "v-" + (friends.length ? layout : "quiet");
    board.innerHTML = !friends.length ? quiet() : { clusters, frequent }[layout](friends, state, now);
    // An odd half-width group takes the full row, so there are no holes.
    const halves = board.querySelectorAll(".half");
    if (halves.length % 2) halves[halves.length - 1].classList.remove("half");
    // Short screens: drop the extras first, then scale down a little, rather than scroll.
    board.style.zoom = "";
    const measure = () => board.offsetHeight / space();
    if (measure() > 1) board.classList.add("tight");
    const over = measure();
    if (over > 1) board.style.zoom = Math.max(0.64, 1 / over);
    if (enter && !RM.matches) board.querySelectorAll(".pc").forEach((c, i) => {
      const r = (a) => (Math.random() * 2 - 1) * a;
      c.style.setProperty("--fx", r(160) + "px"); c.style.setProperty("--fy", 60 + r(120) + "px");
      c.style.setProperty("--fr", r(18) + "deg"); c.style.setProperty("--fd", i * 22 + "ms");
      c.classList.add("fly");
      c.addEventListener("animationend", (e) => { if (e.target === c) c.classList.remove("fly"); });
    });
    if (sheetId) {
      const s = friends.find((f) => f.id === sheetId);
      if (s) $("sheetBody").innerHTML = card(s, state, now) + '<button type="button" class="ghost" data-close>Done</button>';
      else if (sheet.open) sheet.close();
    }
    if (selector) {
      const again = (sheet.open ? sheet : board).querySelector(selector);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function reveal() {
    if (RM.matches) return;
    board.classList.remove("reveal"); void board.offsetWidth; board.classList.add("reveal");
    board.addEventListener("animationend", (e) => { if (e.target === board) board.classList.remove("reveal"); });
  }
  function segment() {
    const b = document.querySelector('[data-tab="' + tab + '"]'), t = document.querySelector(".thumb");
    document.querySelectorAll("[data-tab]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    t.style.left = b.offsetLeft + "px"; t.style.width = b.offsetWidth + "px";
  }

  /* ---------- Taps ---------- */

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
      if (!same && d.answer !== "next") burst(e, d.answer === "join" ? "var(--join)" : "var(--like)");
      render();
      const again = document.querySelector((sheet.open ? "#sheet " : "#board ") + '[data-id="' + CSS.escape(d.id) + '"][data-answer="' + d.answer + '"]');
      if (again && !same && !RM.matches) again.classList.add("pressed");
    } else if (d.open) { sheetId = d.open; render(); sheet.showModal(); }
    else if (d.close !== undefined) b.closest("dialog").close();
    else if (d.tab && d.tab !== tab) { tab = d.tab; segment(); render(true); reveal(); }
    else if (d.quick) { start = 0; dur = 60; burst(e); post({ text: PRESETS[d.quick].text, activity: PRESETS[d.quick].a }); }
    else if (d.edit !== undefined) morph(() => { editing = true; text.value = store.load().myStatus.text; composer(); render(); });
    else if (d.invite !== undefined) invite();
    else if (d.end !== undefined) {
      simTimers.forEach(clearTimeout);
      store.clearMyStatus();
      morph(() => render());
      toast("Ended. Nothing lingers.");
    } else if (d.me !== undefined) { drawPicker(); $("you").showModal(); }
    else if (d.part) {
      const me = person("You"), box = b.closest("dialog");
      store.setMe(Object.assign({ shape: me.shape, extra: me.extra, color: me.color }, { [d.part]: d.v }));
      drawPicker(); render();
      box.querySelector('[data-part="' + d.part + '"][data-v="' + d.v + '"]').focus({ preventScroll: true });
    }
  });
  sheet.addEventListener("close", () => { sheetId = null; });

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

  /* ---------- Joining the real board ---------- */

  const showCode = (c) => c.replace(/(.{4})(?=.)/g, "$1-");
  function invite() {
    const link = location.origin + location.pathname + "#join=" + store.code();
    const words = "Join me on Effort. It shows who's free tonight, no group chat. Code: " + showCode(store.code());
    if (navigator.share) navigator.share({ title: "Effort", text: words, url: link }).catch(() => {});
    else navigator.clipboard.writeText(words + " " + link).then(() => toast("Invite copied. Paste it to your friends."), () => toast("Your code is " + showCode(store.code())));
  }
  function askToJoin() {
    const c = (location.hash.match(/join=([\w-]+)/) || [])[1] || store.code();
    $("joinCode").value = showCode(c.replace(/-/g, "")); $("joinCode").hidden = !!c;
    claim = false; $("joinBtn").textContent = "I'm in"; $("joinOops").textContent = "";
    // Start everyone as someone different, so a new group doesn't all look alike.
    const any = (list) => list[Math.floor(Math.random() * list.length)];
    if (!store.load().me) store.setMe({ shape: any(Object.keys(Ch.SHAPES)), extra: any(Object.keys(Ch.EXTRAS)), color: any(Ch.COLORS)[0] });
    drawPicker();
    document.querySelectorAll("dialog[open]").forEach((d) => { if (d.id !== "join") d.close(); });
    if (!$("join").open) $("join").showModal();
    $("joinName").focus();
  }
  let claim = false;
  $("joinName").addEventListener("input", () => { claim = false; $("joinBtn").textContent = "I'm in"; $("joinOops").textContent = ""; });
  $("join").addEventListener("cancel", (e) => e.preventDefault());
  $("join").addEventListener("close", () => { if (!store.joined()) $("join").showModal(); });
  $("joinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("joinName").value.trim(), code = $("joinCode").value.trim();
    if (!name || !code) { $("joinOops").textContent = name ? "Add the invite code." : "Add your name."; return; }
    $("joinBtn").disabled = true;
    let why;
    try { why = await store.join(code, name, claim); } catch (err) { why = "net"; }
    $("joinBtn").disabled = false;
    if (!why) {
      history.replaceState(null, "", location.pathname);
      $("join").close(); render(true); segment();
      return;
    }
    $("joinOops").textContent = {
      code: "That code doesn't match a board. Check it with whoever invited you.",
      name: "Use a name up to 14 letters.",
      taken: name + " is already here. If that's you on another phone, tap below. If not, change your name.",
      full: "This board is full.",
      net: "Couldn't reach the board. Check your connection and try again.",
    }[why];
    if (why === "code") $("joinCode").hidden = false;
    claim = why === "taken";
    $("joinBtn").textContent = claim ? "That's me" : "I'm in";
  });
  let sure = 0;
  if (store.live) $("leaveBtn").addEventListener("click", () => {
    if (Date.now() - sure > 4000) {
      sure = Date.now(); $("leaveBtn").textContent = "Tap again to leave and delete your posts";
      setTimeout(() => { $("leaveBtn").textContent = "Leave this board"; }, 4000);
    } else store.leave();
  });
  if (store.live) {
    store.onTrouble = toast;
    store.onChange = (before) => {
      if (!store.joined()) return askToJoin();
      $("myCode").textContent = showCode(store.code());
      const old = before ? before.responsesToMe : [], fresh = store.load().responsesToMe.find((r) => !old.some((o) => o.name === r.name));
      justAnswered = fresh ? fresh.name : null; render(); justAnswered = null;
    };
  }
  document.querySelectorAll(store.live ? "[data-demo]" : "[data-live]").forEach((el) => el.remove());

  let toastTimer;
  function toast(msg) {
    $("toast").textContent = msg; $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3200);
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
    $("you").close(); simTimers.forEach(clearTimeout); store.reset(); editing = false; render(true);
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
  window.addEventListener("resize", () => { segment(); refit(); });
  new ResizeObserver(() => { document.body.style.setProperty("--dock", $("dock").offsetHeight + "px"); refit(); }).observe($("dock"));
  if ("serviceWorker" in navigator) window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* plain http or file: fine */ });
  });

  composer(); render(true); segment(); simulate();
  if (store.live) {
    if (store.joined()) $("myCode").textContent = showCode(store.code()); else askToJoin();
    store.start();
  }
  if (document.fonts) document.fonts.ready.then(() => { segment(); render(); });
})();
