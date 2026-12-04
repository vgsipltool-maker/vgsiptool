# VGS FLOW — API server (Supabase / Postgres edition)

This replaces Google Sheets **and** Google Apps Script. It is a small Node server that runs the **existing business rules unchanged** (`backend/*.gs`, the same code the 363 tests cover) and stores everything in Postgres (Supabase). Nothing about the rules, permissions, ID formats or calculations changed.

```
Browser ──HTTPS──▶  server/  (Node 18+, this folder)  ──SQL──▶  Supabase Postgres
 /classic  the full original interface (every module)             71 tables, append-only ledgers,
 /         the new React web app (when STATIC_DIR is set)         hash-chained audit, default-deny
 POST /api one JSON call per action: { token, action, payload }
```

* **Rules thread + database thread.** The rules are synchronous code (written for Apps Script). A helper thread owns the database connection; the rules thread waits for each answer (`src/db-sync.js`). So the rules run unchanged, with real SQL and real transactions.
* **Fast reads.** Every table has a version number that a database trigger bumps on any change (even one made by hand in the Supabase dashboard). The server remembers table contents and re-reads a table only when its version moved, so a typical screen costs 3 queries instead of dozens. Anything a request has written is never read from memory (read-your-writes), and a rolled-back write is never remembered.
* **One transaction per save.** Every write runs in a Postgres transaction under one advisory lock (the old script-wide lock). A failed save leaves nothing behind, and a second save at the same time waits (up to 25 s, then "system is busy").
* **The browser is never trusted.** It never touches the database. Row level security is on for every table with no policies, so even Supabase's public key can read nothing.

## Try it now (no Supabase needed)
```
cd server && npm install
PGLITE=1 DATA_KEY=$(openssl rand -hex 32) node src/index.js      # embedded Postgres, in memory; prints a demo login
```
Open `http://localhost:8787/` (the full original interface) and sign in with the demo administrator it prints. Everything is thrown away when you stop it.

## Go live on Supabase
1. **Create a Supabase project** (choose a region near your server). *Project Settings → Database → Connection string*: copy the **direct** or **session pooler** URI and put your database password in it.
2. **Create the tables and the first administrator** (safe to re-run; it applies only the migrations it has not applied yet and records them in `schema_migrations`):
   ```
   export DATABASE_URL='postgresql://postgres:…@db.xxxx.supabase.co:5432/postgres'
   export DATA_KEY='…'          # see below
   node tools/setup.cjs --admin-name "Your Name" --admin-email you@company.com --admin-password 'Str0ngPass1'
   ```
   The first administrator is the Super Admin and must change the password at first sign-in. `DATA_KEY` seals customers' bank account numbers. If you are moving from the Google version, use the **old** key (Apps Script → Project Settings → Script properties → `DATA_KEY`). If you start fresh, `setup` generates one: store it in a password manager, **it cannot be recovered**.
3. **Move your existing data from the Google Sheets** (skip if starting fresh; it only loads into an empty database):
   ```
   node tools/migrate-from-sheets.cjs --download            # dry run: reads the 7 sheets, changes nothing, lists every problem
   node tools/migrate-from-sheets.cjs --download --apply    # loads it in ONE transaction, then signs in as the Super Admin and reads it back through the app
   ```
   (`--download` needs the sheets shared "anyone with the link"; otherwise download each as `.xlsx` and use `--dir <folder>`.) Passwords and pending invitations carry over; **everyone signs in again** (sessions are not migrated). The Google sheets are only read, never changed.
4. **Run the server in the SAME REGION as the database** on any host that keeps a Node process running. **This matters more than anything else for speed:** every database query is a network round trip, so a server far from the database is slow (measured: about 275 ms per query from India to a Sydney database, so a screen took 1 to 8 seconds). Next to the database a query takes about 2 ms. The live project is in Mumbai (`ap-south-1`): use a Mumbai host, for example Fly.io (`bom`) or AWS (EC2 or Lightsail, `ap-south-1`); DigitalOcean BLR1 (Bangalore) is the nearest of that provider. Do not run it on an office PC or laptop. It must be a normal long-running process: **not** a serverless function and **not** a Supabase Edge Function (the database helper thread needs a normal Node runtime).
   ```
   cd server && npm ci --omit=dev && node src/index.js
   ```
   **Fly.io (Mumbai, `bom`), ready-made:** `fly.toml`, `server/Dockerfile` and the step-by-step guide `DEPLOY_FLY.md` at the project root (about US$2 a month; the image is untested, see the guide).
   **Railway, no Docker:** `railway.json`, a root `package.json` and `DEPLOY_RAILWAY.md` (no Mumbai region there, as far as known; Singapore adds roughly 60 ms per query).
   | Variable | Meaning |
   |---|---|
   | `DATABASE_URL` | Supabase connection string (required) |
   | `DATA_KEY` | secret for bank account numbers (required) |
   | `APP_URL` | public address people use (goes into invitation emails and QR codes), e.g. `https://flow.company.com` |
   | `CORS_ORIGIN` | comma-separated web app addresses allowed to call the API (set it in production; only needed if the React app is hosted elsewhere) |
   | `SMTP_URL`, `MAIL_FROM` | outgoing email for invitations, e.g. `smtps://user:pass@smtp.example.com:465` (without it invitations are created but **not sent**; the answer says so) |
   | `SYNC_SECRET` | optional: switches on the Google Sheets → app sync (`POST /sync/sheets`, signed requests only). Without it that address does not exist. See `sheets-sync/README.md` |
| `MIRROR_URL`, `MIRROR_SECRET` | optional: switch on the app → Google Sheets mirror (both are needed; also `MIRROR_INTERVAL_SECONDS`, `MIRROR_BATCH_ROWS`, `MIRROR_RESYNC_HOURS`, `MIRROR_EXCLUDE`) |
| `STATIC_DIR` | optional: path to the built React app (`web/dist`); then `/` is the React app and the full original interface stays at `/classic` |
   | `TRUSTED_PROXY_HOPS` | how many hosting proxies sit in front of the server (0 to 5), used to find each browser's real address for **Network access** (below). Default: 1 on Railway and Fly (detected), 0 elsewhere. With 0 the `X-Forwarded-For` header is ignored completely |
   | `PORT` | default 8787 (on Railway/Fly the host sets it: do not add it yourself) |
5. **Put it behind HTTPS** (your host does this, or a reverse proxy). The password and session token travel in the request body.
6. **Check it:** open `https://your-address/` (or `/classic`), sign in, open a few screens. `GET /health` answers `{"ok":true}` when the database is reachable.
7. **Backups:** turn on Supabase's automatic backups for your plan, and keep your own periodic `pg_dump`. (The old daily copy of the sheets no longer exists.)

### Accounts and roles
There may be multiple **Super Admins**. **Only a Super Admin adds people:** *User & Access Management → Add user* takes a name, email, a **role** (start from a template such as Sales Operator or Storekeeper, then adjust) and a **password** the owner sets or generates. The person can sign in **straight away** with that email and password: no email, no activation code, no SMTP needed. By default they are asked to choose their own password the first time (the owner can untick that). A new member sees **nothing** until screens are ticked (View / Create / Edit / Export / Cancel-Reverse per screen); the server enforces this on every request, and a change applies on the person's next click. A Super Admin can **Set password** for any member (forgotten password; it also clears a lock-out), suspend, deactivate or reactivate them. Nobody can register themselves. Creating an administrator account: `node tools/setup.cjs --admin-name … --admin-email … --admin-password …`; adding another Super Admin: `node tools/set-super-admin.cjs --email <address> --add`; transferring ownership (the previous owner becomes an ordinary Admin): `node tools/set-super-admin.cjs --email <address> --move`. The audit trail and stock ledgers cannot be edited by anyone, including Super Admins. (The older emailed-invitation actions still exist in the backend but the screen no longer uses them.)

### Network access (Super Admin only)
*User & Access Management → Network access* lets the owner restrict **where members may sign in from**: a list of allowed addresses or ranges (`203.0.113.7`, `203.0.113.0/24`, IPv4 or IPv6) and an on/off switch. When it is on, every request of every member must come from a listed network, at sign-in **and on every later click**, so a session cannot be carried to another network; a refused person sees "Signing in is not allowed from this network". **The owner is never restricted**, so a wrong entry cannot lock the owner out; the dialog shows the address the server sees for you and lists who was refused in the last six hours. Changes are in the audit trail and apply at once. The address comes from the server, never from the browser: a forged `X-Forwarded-For` or a `net` field in the request is ignored (see `TRUSTED_PROXY_HOPS`). **After deploying, open the dialog and check that "the address you are on right now" is your real public address** (search "what is my IP"); if it shows an internal address, the number of proxies is wrong, so set `TRUSTED_PROXY_HOPS`. Limits: a home connection may change its address; per-person rules, and exceptions for single members, do not exist (one list for all members); the internal Google Sheets sync is not address-checked (it is signed instead). Tests: `tests/network.test.js` (7), `server/test/network.test.js` (5), `server/test/network-ui.cjs` (15, in a real browser).

### Google Sheets two-way sync (optional)
**App → sheets:** every change saved in the app is mirrored to the matching tab of the matching Google spreadsheet within about 20 seconds (all 68 tabs; passwords and sealed bank numbers excluded). Saving never waits for Google. **Sheets → app:** people may edit the master-data tabs (customers, suppliers, categories, store locations, outbox sizes) in Google Sheets; edits reach the app within seconds, through the app's own rules. Guide: `sheets-sync/README.md`. Rehearse without changing anything: `node tools/sheet-sync-rehearsal.cjs` (what the sync would do with your real sheets) and `node tools/sheet-mirror-plan.cjs` (what the mirror would write first).

### Which interface?
* **Full original interface** at `/` (or `/classic`): every screen of every module, working on Supabase today.
* **New React web app** (`web/`): so far the sign-in, the shell, the password change and **Home › Command Centre**; other screens say "Not available in this version yet". Build it with no settings and serve it from this server: `cd web && npm run build`, then run the server with `STATIC_DIR=../web/dist`. Because the React app does not yet read QR links (`?order=`) or invitation links (`?activate=`), set `APP_URL` to the `/classic` address (e.g. `https://flow.company.com/classic`) until the React app covers them.

## Tests (nothing here needs Supabase)
| Command | What it proves | Result |
|---|---|---|
| `npm test` | the real HTTP server (sign-in, business flow, permissions, lock-out, CORS, bad input, size limit, mail, QR/invite boot), the production `pg` driver over the Postgres wire protocol, the table cache (repeat requests, read-your-writes, rollback, changes made outside the app) **and the Google Sheets sync and mirror** (sheet → app: 17 engine + 14 agent tests; app → sheet: 19 mirror tests + 4 end-to-end tests with the real server process; all against a mock of Google) | 80 / 80 |
| `npm run test:diff` | **every API call the 363 original tests make is also run on Postgres; responses and resulting data must match.** | 9,485 calls; only explained differences, see below |
| `node test/classic-ui-smoke.cjs` | sign in to the original interface and open every screen of every module against Postgres | 35 / 35 |
| `node tools/migrate-from-sheets.cjs --dir <xlsx folder>` | dry run on your real sheets, then `--apply` rehearsed on an embedded database | 82 rows, counts match, 47-entry audit chain verified, the app reads them |
| `web`: `npm test`, `node e2e/smoke.cjs` | the React app against this server | 35 unit + 42 browser checks |

**What `test:diff` found.** After one fix it found no difference in response or data except these, all expected: (a) tests that simulate a *damaged or old Google sheet* (missing columns, injected write failures, a busy lock): Postgres has neither; (b) Packing tests that invent a dispatch id: the database now refuses a carton link to a dispatch that does not exist (a guarantee the sheets never had). The one real bug it found: a person-typed local time (`2026-11-04T09:30`) was being shifted by 5.5 hours; those columns are now stored as typed.

## What is NOT proven (read this)
* **Never run against a real Supabase project.** Verified on real PostgreSQL 16 (embedded) including the production driver over the wire protocol. Still to see live: TLS, Supabase's pooler, network latency (each request reads whole tables, as the Sheets version did, so keep the server in the same region as the database), your real data volume.
* **Throughput:** the rules run one request at a time per server process. That is comfortable for a factory team; to scale, run several instances (writes are serialised by the database lock, so they stay correct).
* **The React app is partial** (Command Centre only); use `/classic` for everything else.
* **Not carried over on purpose:** the Google backups and the cross-sheet journal (a transaction replaces it), Google Drive attachments (files are now stored in the database, 5 MB each), and Apps Script's "Set up" menu (use `tools/setup.cjs`).
* **Email** needs an SMTP account you provide; invitations without it are created but not delivered.
* A few Planning-module upgrade paths for *old sheets* do not exist (the module stays locked, as before).
