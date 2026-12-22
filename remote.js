/*
 * The real shared board, with the same interface as LocalDataStore in data.js:
 * reads come from a saved copy, changes show at once and are then confirmed by
 * the server. Extra: live, joined(), join(), leave(), code(), onChange, onTrouble.
 */
(function () {
  "use strict";
  const KEY = "effort.live.v1", EVERY = 10000;
  const blank = () => ({ version: 1, me: null, myName: "", myStatus: null, friends: [], roster: [], myResponses: {}, responsesToMe: [] });

  class RemoteDataStore {
    constructor(cfg) {
      this.live = true; this.cfg = cfg; this.waiting = 0; this.queue = Promise.resolve(); this.seen = "";
      this.onChange = this.onTrouble = () => {};
      let s = null;
      try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* blocked or empty */ }
      this.saved = Object.assign({ token: "", code: "" }, s, { state: Object.assign(blank(), s && s.state) });
      this.good = JSON.stringify(this.saved.state);   // last board the server confirmed
    }
    start() {
      const go = () => { if (!document.hidden) this.refresh(); };
      setInterval(go, EVERY);
      document.addEventListener("visibilitychange", go);
      window.addEventListener("online", go);
      go();
    }
    save() { try { localStorage.setItem(KEY, JSON.stringify(this.saved)); } catch (e) { /* memory only */ } }
    joined() { return !!this.saved.token; }
    code() { return this.saved.code; }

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
      if (d.reason === "signed_out") { this.saved = { token: "", code: this.saved.code, state: blank() }; this.save(); this.seen = ""; return this.onChange(); }
      const s = blank(), look = ({ shape, extra, color }) => ({ shape, extra, color });
      s.myName = d.me.name; s.me = look(d.me); s.roster = d.roster;
      d.statuses.forEach((x) => {
        const st = { id: x.id, name: x.mine ? "You" : x.name, text: x.text, activity: x.activity, startAt: x.startAt, endAt: x.endAt,
          responses: x.answers.filter((a) => !a.mine).map(({ name, kind }) => ({ name, kind })) };
        if (x.mine) { s.myStatus = st; s.responsesToMe = st.responses; return; }
        s.friends.push(st);
        const mine = x.answers.find((a) => a.mine);
        if (mine) s.myResponses[x.id] = mine.kind;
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
        } catch (e) {
          this.waiting--;
          if (!this.waiting && token === this.saved.token) { this.saved.state = JSON.parse(this.good); this.save(); this.onChange(); }
          this.onTrouble("That didn't reach the board. Check your connection and try again.");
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

    async join(code, name, claim) {
      const me = this.saved.state.me || window.EffortData.defaultMe;
      const d = await this.rpc("join", { p_code: code, p_name: name, p_look: me, p_claim: !!claim });
      if (!d.ok) return d.reason;
      this.saved.token = d.token; this.saved.code = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
      delete d.token;
      this.take(d);
      return "";
    }
    leave() { return this.send("leave", {}); }

    postStatus(input) {
      const s = this.saved.state;
      s.myStatus = Object.assign({ id: "new", name: "You", responses: [] }, input);
      s.responsesToMe = [];
      this.save();
      this.send("post", { p_text: input.text, p_activity: input.activity, p_start: Math.round(input.startAt), p_end: Math.round(input.endAt) });
    }
    clearMyStatus() {
      this.saved.state.myStatus = null; this.saved.state.responsesToMe = [];
      this.save(); this.send("end", {});
    }
    respond(id, kind) {
      const r = this.saved.state.myResponses;
      if (kind) r[id] = kind; else delete r[id];
      this.save(); this.send("answer", { p_status: id, p_kind: kind || null });
    }
    setMe(me) {
      this.saved.state.me = me; this.save();
      clearTimeout(this.lookTimer);   // one save after a run of taps
      if (this.joined()) this.lookTimer = setTimeout(() => { this.lookTimer = 0; this.send("look", { p_look: this.saved.state.me }); }, 700);
    }
  }
  window.EffortRemote = RemoteDataStore;
})();
