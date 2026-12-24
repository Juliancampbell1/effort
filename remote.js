/*
 * The real shared board, with the same interface as LocalDataStore in data.js:
 * reads come from a saved copy, changes show at once and are then confirmed by
 * the server. Extra: live, joined(), join(), back(), peek(), friend(), unfriend(),
 * newLink(), leave(), code() (my "add me" code), secret() (my private code), onChange, onTrouble.
 */
(function () {
  "use strict";
  const KEY = "effort.live.v1", EVERY = 10000;
  const blank = () => ({ version: 1, me: null, myName: "", myStatus: null, friends: [], roster: [], myResponses: {}, myNotes: {}, responsesToMe: [] });

  class RemoteDataStore {
    constructor(cfg) {
      this.live = true; this.cfg = cfg; this.waiting = 0; this.queue = Promise.resolve(); this.seen = "";
      this.onChange = this.onTrouble = () => {};
      let s = null;
      try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* blocked or empty */ }
      this.saved = Object.assign({ token: "", secret: "" }, s, { state: Object.assign(blank(), s && s.state) });
      this.good = JSON.stringify(this.saved.state);   // last board the server confirmed
    }
    start() {
      const go = () => { if (!document.hidden) this.refresh(); };
      setInterval(go, EVERY);
      document.addEventListener("visibilitychange", go);
      window.addEventListener("online", go);
      go();
      // Phones quietly change their notification address now and then.
      if (this.joined() && this.pings() === "on") this.subscribe().catch(() => {});
      if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", go);
      // Phones from before private codes existed get one now.
      if (this.joined() && !this.saved.secret) this.rpc("secret", { p_token: this.saved.token }).then((d) => { if (d.ok) { this.saved.secret = d.secret; this.save(); this.onChange(); } }, () => {});
    }
    save() { try { localStorage.setItem(KEY, JSON.stringify(this.saved)); } catch (e) { /* memory only */ } }
    joined() { return !!this.saved.token; }
    code() { return this.saved.state.code || ""; }
    secret() { return this.saved.secret || ""; }

    load() {
      const s = this.saved.state;
      if (s.myStatus && s.myStatus.endAt <= Date.now()) { s.myStatus = null; s.responsesToMe = []; }
      return s;
    }

    async rpc(name, args) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 12000);
      try {
        const r = await fetch(this.cfg.url.replace(/\/$/, "") + "/rest/v1/rpc/effort_" + name, {
          method: "POST", signal: stop.signal, cache: "no-store",
          headers: { "Content-Type": "application/json", apikey: this.cfg.key }, body: JSON.stringify(args),
        });
        if (!r.ok) throw new Error("board answered " + r.status);
        return await r.json();
      } finally { clearTimeout(t); }
    }
    take(d) {
      if (d.reason === "signed_out") { this.saved = { token: "", secret: "", state: blank() }; this.save(); this.seen = ""; return this.onChange(); }
      const s = blank(), look = ({ shape, extra, color }) => ({ shape, extra, color });
      s.myName = d.me.name; s.code = d.code || ""; s.pushKey = d.pushKey || ""; s.me = look(d.me); s.roster = d.roster;
      d.statuses.forEach((x) => {
        const st = { id: x.id, name: x.mine ? "You" : x.name, text: x.text, activity: x.activity, startAt: x.startAt, endAt: x.endAt,
          responses: x.answers.filter((a) => !a.mine).map(({ name, kind, note }) => ({ name, kind, note })) };
        if (x.mine) { s.myStatus = st; s.responsesToMe = st.responses; return; }
        s.friends.push(st);
        const mine = x.answers.find((a) => a.mine);
        if (mine) { s.myResponses[x.id] = mine.kind; if (mine.note) s.myNotes[x.id] = mine.note; }
      });
      const now = JSON.stringify(d);
      const before = this.saved.state;
      this.saved.state = s; this.good = JSON.stringify(s); this.save();
      if (now !== this.seen) { this.seen = now; this.onChange(before); }
    }
    // Changes go one at a time, in order. A refresh never overwrites a newer change.
    send(name, args) {
      this.waiting++; this.seen = "";
      this.queue = this.queue.then(async () => {
        const token = this.saved.token;
        try {
          const d = await this.rpc(name, Object.assign({ p_token: token }, args));
          this.waiting--;
          if (token !== this.saved.token) return;
          if (!this.waiting) this.take(d);
          if (d.reason === "time") this.onTrouble("That time has passed. Pick another.");
          return d;
        } catch (e) {
          this.waiting--;
          if (!this.waiting && token === this.saved.token) { this.saved.state = JSON.parse(this.good); this.save(); this.onChange(); }
          this.onTrouble("That didn't go through. Check your connection and try again.");
          this.refresh();
        }
      });
      return this.queue;
    }
    async refresh() {
      if (!this.joined() || this.waiting || this.busy || this.lookTimer) return;
      this.busy = true;
      const token = this.saved.token, order = this.queue;
      try {
        const d = await this.rpc("board", { p_token: token });
        if (!this.waiting && order === this.queue && token === this.saved.token) this.take(d);
      } catch (e) { /* offline: keep showing the saved board, try again soon */ }
      this.busy = false;
    }

    // New here through someone's link, or back on a new phone with the private code.
    async join(code, name) {
      return this.enter(await this.rpc("join", { p_code: code, p_name: name, p_look: this.saved.state.me || window.EffortData.defaultMe }));
    }
    async back(secret) { return this.enter(await this.rpc("back", { p_secret: secret })); }
    enter(d) {
      if (!d.ok) return d.reason;
      this.saved.token = d.token; this.saved.secret = d.secret;
      delete d.token; delete d.secret;
      this.take(d);
      return "";
    }
    peek(code) { return this.rpc("peek", { p_code: code, p_token: this.saved.token || null }); }
    friend(code) { return this.send("friend", { p_code: code }); }
    unfriend(id) { return this.send("unfriend", { p_id: id }); }
    newLink() { return this.send("link", {}); }
    leave() { return this.send("leave", {}); }

    postStatus(input) {
      const s = this.saved.state;
      s.myStatus = Object.assign({ id: "new", name: "You", responses: [] }, input);
      s.responsesToMe = [];
      this.save();
      return this.send("post", { p_text: input.text, p_activity: input.activity, p_start: Math.round(input.startAt), p_end: Math.round(input.endAt) });
    }
    clearMyStatus() {
      this.saved.state.myStatus = null; this.saved.state.responsesToMe = [];
      this.save(); this.send("end", {});
    }
    respond(id, kind, note) {
      const r = this.saved.state.myResponses, n = this.saved.state.myNotes || (this.saved.state.myNotes = {});
      if (kind) r[id] = kind; else delete r[id];
      if (note) n[id] = note; else delete n[id];
      this.save(); this.send("answer", { p_status: id, p_kind: kind || null, p_note: note || null });
    }

    /* Notifications: "on", "off", "blocked", "homescreen" (iPhone, not added yet) or "none". */
    pings() {
      if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return this.ios() && !navigator.standalone ? "homescreen" : "none";
      if (Notification.permission === "denied") return "blocked";
      return this.saved.push && Notification.permission === "granted" ? "on" : "off";
    }
    ios() { return "standalone" in navigator && navigator.maxTouchPoints > 0; }
    async pingsOn() {
      if (await Notification.requestPermission() !== "granted") return false;
      await this.subscribe();
      return true;
    }
    async subscribe() {
      const reg = await navigator.serviceWorker.ready, key = this.saved.state.pushKey;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const { endpoint, keys } = sub.toJSON();
      if (this.saved.push === endpoint) return;
      const d = await this.rpc("push", { p_token: this.saved.token, p_sub: { endpoint, p256dh: keys.p256dh, auth: keys.auth } });
      if (!d.ok) throw new Error("push " + d.reason);
      this.saved.push = endpoint; this.save();
    }
    async pingsOff() {
      const d = await this.rpc("push", { p_token: this.saved.token, p_sub: null });
      this.saved.push = ""; this.save();
      const sub = d && await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    }
    setMe(me) {
      this.saved.state.me = me; this.save();
      clearTimeout(this.lookTimer);   // one save after a run of taps
      if (this.joined()) this.lookTimer = setTimeout(() => { this.lookTimer = 0; this.send("look", { p_look: this.saved.state.me }); }, 700);
    }
  }
  window.EffortRemote = RemoteDataStore;
})();
