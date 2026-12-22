// Effort's notification sender (Supabase Edge Function "push").
// The database calls it with the id of a one-time slip in effort.outbox. An unknown
// or used id does nothing, so it needs no login. No keys live in this file.
const te = new TextEncoder();
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const raw = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = { name: "ECDH", namedCurve: "P-256" }, SIGN = { name: "ECDSA", namedCurve: "P-256" };

function serviceKey() {
  const old = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return old || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || "";
}
async function rpc(name, args) {
  const key = serviceKey(), headers = { "Content-Type": "application/json", apikey: key };
  if (key.startsWith("ey")) headers.Authorization = "Bearer " + key;
  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/effort_push_" + name, { method: "POST", headers, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(name + " " + r.status);
  return r.status === 204 ? null : r.json();
}
async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
// RFC 8291: only the receiving phone can read the message.
async function seal(text, phone) {
  const theirs = raw(phone.p256dh), mine = await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, EC, false, []) }, mine.privateKey, 256));
  const ikm = await hkdf(raw(phone.auth), shared, join(te.encode("WebPush: info\0"), theirs, pub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(te.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), pub, body);
}
async function ticket(endpoint, vapid) {
  const part = (o) => b64(te.encode(JSON.stringify(o)));
  const head = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "https://juliancampbell1.github.io/effort/" });
  const key = await crypto.subtle.importKey("jwk", vapid.private, SIGN, false, ["sign"]);
  return "vapid t=" + head + "." + b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(head))) + ", k=" + vapid.public;
}
async function send(phone, message, vapid) {
  const r = await fetch(phone.endpoint, {
    method: "POST", signal: AbortSignal.timeout(10000), redirect: "manual",
    headers: { Authorization: await ticket(phone.endpoint, vapid), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "7200", Urgency: "high" },
    body: await seal(JSON.stringify(message), phone),
  });
  await r.body?.cancel();
  if (r.status === 404 || r.status === 410) await rpc("gone", { p_endpoint: phone.endpoint });
  return r.status;
}

Deno.serve(async (req) => {
  try {
    const id = String((await req.json().catch(() => ({}))).id || "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("no", { status: 400 });
    const slip = await rpc("claim", { p_id: id });
    if (!slip.vapid) {   // first run: make the key pair once
      const k = await crypto.subtle.generateKey(SIGN, true, ["sign", "verify"]);
      const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", k.privateKey);
      await rpc("key", { p_vapid: { public: b64(await crypto.subtle.exportKey("raw", k.publicKey)), private: { kty, crv, x, y, d } } });
      return new Response("ready");
    }
    const done = await Promise.allSettled(slip.phones.map((p) => send(p, slip.message, slip.vapid)));
    const bad = done.filter((d) => d.status === "rejected" || d.value >= 300).map((d) => d.value || String(d.reason));
    if (bad.length) console.log("not delivered:", bad.join(", "));
    return new Response("ok");
  } catch (e) { console.error(String(e)); return new Response("error", { status: 500 }); }
});
