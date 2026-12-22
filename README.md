# Effort

**Current state (2026-12-22):** live for real friends at GitHub Pages. The main
screen is only people and their posts, answerable right there, with one bar to type
what you're doing. Black, orange and blue, a character per friend.

It runs two ways, decided by `config.js`:
- both values empty: a demo with simulated friends, nothing leaves the phone;
- a Supabase address and publishable key: the real shared board (`remote.js`),
  opened with the group's invite code.

**Setting up the board:** run `db/schema.sql` once in a new Supabase project, then
add one row to `effort.boards` with your invite code (never commit the code).
Put the project URL and *publishable* key in `config.js`. To rotate the code,
update that row; phones already in stay in.

**Privacy:** the public key can only call the `effort_*` functions; tables are
locked. Anyone with the invite code can join, and can come back under an existing
name (that is how a new phone works, since there are no passwords).

**Publishing:** push only the app files and `db/`, not `docs/` or the handoffs.
Bump `CACHE_VERSION` in `sw.js` when app files change.

---

# Checkpoint 1 notes (PWA demo)

> Wondering where your friends are? So are they.

Effort is a status-posting + check-in app for a **small group of friends only**.
The biggest principle: **without another group chat.** You post what you're
doing and for how long, friends answer with exactly three options —
**Join / ♥ Like / Next time** — and the status expires on its own.
A few join. Everyone answers. Nobody gets silence.

No feed, followers, algorithm, public signup, DMs, streaks, likes-as-score,
or permanent chat thread.

## What checkpoint 1 is (and is not)

**Is:** an installable PWA (Progressive Web App) — a website that installs to
the home screen, opens full-screen, and works offline for its shell. It has:

- Status composer: presets + short free text, start now or later, duration
- Automatic expiry, with "min left" / "starts in" windows
- One "tonight" board: current **and** later statuses
- Overlap labels on board cards ("overlaps yours") for coinciding windows
- Join / ♥ Like / Next time with press states and who answered
- Local persistence (your post and answers survive reloads)
- Add-to-home-screen flow (install prompt on Android/Chrome, instructions
  for iPhone/Safari)
- **Clearly-labeled simulated friends** so the real flow can be felt

**Is not:** synced. Nothing leaves this browser. Friends' phones cannot see
each other yet — that needs the small backend in checkpoint 2. GitHub Pages
only serves the app; it is not the meeting point where phones sync.

## Run it locally

Service workers and install prompts need `http://localhost` or HTTPS —
opening `index.html` as a `file://` still shows the board, but won't install.

```bash
cd effort-pwa
python3 -m http.server 8000
# open http://localhost:8000 on this computer
```

To try it on your phone before publishing, the phone needs to reach the
computer on the same Wi-Fi (`http://<computer-ip>:8000`), but install /
service-worker features require HTTPS or localhost — so the real phone test
is after GitHub Pages (below), which is HTTPS.

## Publish with your GitHub repo + GitHub Pages

Nothing has been pushed anywhere. When you're ready:

1. Create a new GitHub repo (e.g. `effort`) — public or private both work
   for Pages on paid plans; public is simplest for a free account. The code
   contains no secrets; your group stays private via the invite code in
   checkpoint 2, not via hiding the app.
2. Push the **contents of this folder** to the repo root
   (`index.html` must sit at the top level, or in a `/docs` folder if you
   prefer — then pick that folder in step 3).

   ```bash
   cd effort-pwa
   git init && git add . && git commit -m "Effort checkpoint 1: PWA demo"
   git branch -M main
   git remote add origin https://github.com/<you>/effort.git
   git push -u origin main
   ```

3. On GitHub: repo → **Settings → Pages → Build and deployment →
   Deploy from a branch → `main` / `/ (root)`** → Save.
4. After a minute the app is live at `https://<you>.github.io/effort/`.
   Send that link to friends; each taps **Add to Home Screen** once.
5. Updates: push to `main`, everyone gets the new version on next open.
   If you change shell files, bump `CACHE_VERSION` in `sw.js`.

All paths in the app are relative, so it works from a project subpath
(`/effort/`) without configuration.

## Project structure

```
index.html            app shell / layout
styles.css            DPW night styling, mobile first
app.js                UI only — composer, board, install prompt
config.js             shared board address (empty = demo)
remote.js             the real shared board, same interface as data.js
db/schema.sql         database tables, rules and functions
characters.js         friend characters: shapes, extras, colors
fonts/                Gabarito + Figtree (open licenses), work offline
data.js               data layer (the checkpoint-2 seam, see below)
manifest.webmanifest  install metadata + icons
sw.js                 service worker: offline shell; push lands here later
icons/                original headset character icon (192 / 512 / maskable / Apple)
HANDOFF.md            checkpoint 1 copy-and-paste handoff prompt
HANDOFF-checkpoint-2.md  checkpoint 2 copy-and-paste handoff prompt
docs/SOURCE-MATERIAL.md  source index: prompts, decisions, spec, verification
```

Source material lives with the code, per Julian's rule — prompts, specs,
decisions, and assets are preserved and copyable, not just final outputs.
Start at `docs/SOURCE-MATERIAL.md`.

## How checkpoint 2 slots in (no rewrite)

`app.js` only talks to a store interface defined in `data.js`:
`load / postStatus / clearMyStatus / respond / reset`.
Checkpoint 1's `LocalDataStore` keeps everything in `localStorage` with
simulated friends. Checkpoint 2 adds a `RemoteDataStore` with the same
interface backed by one small backend. Decisions remaining:

1. **Shared sync backend** — where statuses/responses live so every phone
   sees the same board. Small options: Supabase, Firebase, or a tiny
   Cloudflare Worker + KV/D1. All have free tiers big enough for one friend
   group; pick based on comfort, not scale.
2. **Invite code** — one shared code (or per-friend links) so only your
   group is on the board. No public signup, no accounts/passwords if we can
   help it.
3. **Notifications** — the hard part, especially iPhone: Web Push works for
   PWAs on iOS 16.4+ **only after** the app is added to the home screen, and
   each friend must grant permission. Android/Chrome is more forgiving.
   Design rule from the concept: gentle nudges only ("Maya posted: free
   til 9"), never group-chat noise. Expiry also means stale notifications
   should die with the status.

Also to decide then: display names/avatars (initials + colors for now,
original art only — no real platform logos/icons/UI copies), and whether
comments exist at all (if ever, they expire with the status).

## Guardrails kept

- Original UI only; no real Xbox/Discord/Minecraft/Halo/BeReal logos,
  icons, characters, or UI copies. Game names appear in text only.
- Simulated friends are labeled as simulated everywhere they appear.
- Statuses expire; there is no permanent thread to keep up with.

## Notes and notifications

"Next time" can carry a few words (60 letters, one per person, gone when the post
ends). Phones that tap the bell get a notification when a friend posts, someone
joins them, or someone says next time with words. Likes stay silent, and changing a
post within five minutes updates the notification without another buzz.

To set it up on a new Supabase project, after `db/schema.sql`: turn on `pg_net`,
run `db/002-notes-and-notifications.sql`, deploy `db/push/index.ts` as an Edge
Function called `push` (JWT check off, it only accepts one-time ids), call it once
so it makes its key, then store its address:
`insert into effort.settings values ('sender', '"https://YOUR-PROJECT.supabase.co/functions/v1/push"');`
