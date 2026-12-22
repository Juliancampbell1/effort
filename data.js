/*
 * Effort data layer.
 *
 * The UI (app.js) only talks to a store with this interface:
 *   load()                      -> state
 *   postStatus({text,startAt,endAt})
 *   clearMyStatus()
 *   setMe({shape,extra,color})   my character
 *   respond(statusId, kind, note)   kind: "join" | "like" | "next" | null; note: a few words with "next"
 *   addSimulatedResponse(kind, name)   (demo only)
 *   reset({quiet})             (demo only; quiet = nobody has posted)
 *
 * Checkpoint 1 ships LocalDataStore: everything lives in this browser's
 * localStorage, and the "friends" are simulated seed data.
 *
 * Checkpoint 2 swaps in a RemoteDataStore with the same interface backed by
 * a small backend (shared board, invite code, notifications). No UI rewrite.
 *
 * State shape:
 * {
 *   version: 1,
 *   seededAt: number,
 *   myStatus: Status | null,
 *   friends: Status[],                  // simulated in checkpoint 1
 *   myResponses: { [statusId]: kind },  // how I answered each friend
 *   responsesToMe: [{ name, kind }],    // simulated in checkpoint 1
 * }
 * Status: { id, name, text, startAt, endAt, color, simulated,
 *           activity: "gaming" | "watching" | "food" | "around",
 *           responses: [{ name, kind }] }  // other people's answers
 */
(function () {
  "use strict";

  var STORAGE_KEY = "effort.v1";
  var MIN = 60 * 1000;

  // Decision Q6: a status belongs to "tonight", which ends at 2 a.m.
  // Nothing can start after that, and every window is cut off there.
  function tonightEnd(now) {
    var d = new Date(now);
    if (d.getHours() >= 2) d.setDate(d.getDate() + 1);
    d.setHours(2, 0, 0, 0);
    return d.getTime();
  }

  // Which "frequent" group a status belongs to (gaming first, decision Q5).
  function guessActivity(text) {
    var t = String(text).toLowerCase();
    // "Minecraft" means playing it, unless they say they're watching it.
    if (/\bwatch|movie|episode|video|youtube|twitch|\b(a|the|tv) shows?\b/.test(t)) return "watching";
    if (/minecraft|halo|fortnite|roblox|xbox|playstation|gaming|playing|\bgam(e|es)\b|party's open|ranked|lobby/.test(t)) return "gaming";
    if (/food|\beat|dinner|lunch|breakfast|grabbing|pizza|cook|coffee/.test(t)) return "food";
    return "around";
  }

  function uid() {
    return "s" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
  }

  // Simulated friends, seeded relative to first open so windows feel live.
  // Variety is deliberate: overlapping and non-overlapping windows, a few
  // joining, others liking / next-time. Nobody gets silence.
  function seedFriends(now) {
    var cutoff = tonightEnd(now);
    function st(name, text, startMin, endMin, color, responses) {
      return {
        id: uid() + name,
        name: name,
        text: text,
        startAt: now + startMin * MIN,
        endAt: Math.min(now + endMin * MIN, cutoff),
        activity: guessActivity(text),
        color: color,
        simulated: true,
        responses: responses || [],
      };
    }
    return [
      st("Alex", "Playing Halo til later — party's open", -25, 70, "#7cc7ff", [
        { name: "Theo", kind: "join" },
        { name: "Zoe", kind: "next" },
      ]),
      st("Maya", "Playing Minecraft — hop on, world is up", 20, 140, "#7ee2a8", [
        { name: "Sam", kind: "join" },
        { name: "Nina", kind: "like" },
      ]),
      st("Nina", "Free after dinner, up for anything", 55, 175, "#ff8fab", [
        { name: "Maya", kind: "like" },
      ]),
      st("Sam", "Grabbing food, then around", -10, 50, "#ffd166", [
        { name: "Alex", kind: "like" },
        { name: "Theo", kind: "next" },
      ]),
      st("Theo", "Studying but around — ping me if something starts", -40, 110, "#c3a6ff", [
        { name: "Nina", kind: "like" },
      ]),
      st("Zoe", "Watching the game at mine, door's open", 90, 230, "#3fd0c9", [
        { name: "Sam", kind: "next" },
      ]),
    ].filter(function (f) { return f.startAt < cutoff; });
  }

  // Everyone in the group, status or not. Shown only on a quiet board.
  var ROSTER = [
    { name: "Alex", color: "#7cc7ff", shape: "block", extra: "headset" },
    { name: "Maya", color: "#7ee2a8", shape: "cat", extra: "bow" },
    { name: "Nina", color: "#ff8fab", shape: "flower", extra: "sprout" },
    { name: "Sam", color: "#ffd166", shape: "bear", extra: "cap" },
    { name: "Theo", color: "#c3a6ff", shape: "ghost", extra: "glasses" },
    { name: "Zoe", color: "#3fd0c9", shape: "drop", extra: "beanie" },
  ];
  var ME = { shape: "round", extra: "none", color: "#ff6b12" };

  function freshState(now, quiet) {
    return {
      version: 1,
      seededAt: now,
      myStatus: null,
      friends: quiet ? [] : seedFriends(now),
      myResponses: {},
      responsesToMe: [],
    };
  }

  function LocalDataStore(storage, key) {
    this.storage = storage || null;
    this.key = key || STORAGE_KEY;
    if (!storage) try { this.storage = window.localStorage; } catch (e) { /* blocked: memory only */ }
    this.state = null;
  }

  LocalDataStore.prototype.load = function () {
    if (this.state) return this.state;
    var raw = null;
    try { raw = this.storage.getItem(this.key); } catch (e) { /* private mode */ }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1) { this.state = parsed; return this.state; }
      } catch (e) { /* fall through to fresh */ }
    }
    this.state = freshState(Date.now());
    this.save();
    return this.state;
  };

  LocalDataStore.prototype.save = function () {
    try { this.storage.setItem(this.key, JSON.stringify(this.state)); } catch (e) { /* ignore */ }
  };

  LocalDataStore.prototype.postStatus = function (input) {
    this.load();
    this.state.myStatus = {
      id: uid(),
      name: "You",
      text: input.text,
      startAt: input.startAt,
      endAt: Math.min(input.endAt, tonightEnd(Date.now())),
      activity: input.activity || guessActivity(input.text),
      color: "#ffb454",
      simulated: false,
      responses: [],
    };
    this.state.responsesToMe = [];
    this.save();
    return this.state.myStatus;
  };

  // My character: { shape, extra, color }. Survives a demo reset.
  LocalDataStore.prototype.setMe = function (me) {
    this.load();
    this.state.me = me;
    this.save();
  };

  LocalDataStore.prototype.clearMyStatus = function () {
    this.load();
    this.state.myStatus = null;
    this.state.responsesToMe = [];
    this.save();
  };

  // kind === null clears my answer. One answer per status: choosing a new
  // kind replaces the old one, tapping the same kind again undoes it.
  LocalDataStore.prototype.respond = function (statusId, kind, note) {
    this.load();
    var notes = this.state.myNotes || (this.state.myNotes = {});
    if (note) notes[statusId] = note; else delete notes[statusId];
    if (kind) this.state.myResponses[statusId] = kind;
    else delete this.state.myResponses[statusId];
    this.save();
  };

  LocalDataStore.prototype.addSimulatedResponse = function (name, kind, note) {
    this.load();
    if (!this.state.myStatus) return false;
    if (this.state.responsesToMe.some(function (r) { return r.name === name; })) return false;
    this.state.responsesToMe.push({ name: name, kind: kind, note: note });
    this.save();
    return true;
  };

  LocalDataStore.prototype.reset = function (opts) {
    var me = this.load().me;
    this.state = freshState(Date.now(), opts && opts.quiet);
    if (me) this.state.me = me;
    this.save();
    return this.state;
  };

  // Picks you have used before, newest first, and how long you usually say.
  var USUALS = "effort.usuals";
  function usuals() {
    try { return JSON.parse(localStorage.getItem(USUALS)) || { list: [], dur: 60 }; } catch (e) { return { list: [], dur: 60 }; }
  }
  function remember(text, dur) {
    var list = [text].concat(usuals().list.filter(function (t) { return t !== text; })).slice(0, 3);
    try { localStorage.setItem(USUALS, JSON.stringify({ list: list, dur: dur })); } catch (e) { /* ignore */ }
  }

  window.EffortData = {
    LocalDataStore: LocalDataStore,
    createStore: function () {
      var c = window.EFFORT_CONFIG || {};
      return c.url && c.key ? new window.EffortRemote(c) : new LocalDataStore();
    },
    usuals: usuals,
    remember: remember,
    tonightEnd: tonightEnd,
    guessActivity: guessActivity,
    roster: ROSTER,
    defaultMe: ME,
  };
})();
