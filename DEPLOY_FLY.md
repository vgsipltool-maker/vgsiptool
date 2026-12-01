# Deploy VGS FLOW to Fly.io (Mumbai) — the cheapest always-on setup

**What this is:** one small always-on machine in Mumbai running `server/` (the API + the original interface at `/classic` + the Google Sheets sync and mirror). The database is on Supabase in Mumbai (ap-south-1; moved from Sydney on 2026-11-29). Fly builds the image for you on its own builder: **you do not need Docker installed.**

**Status:** `server/Dockerfile`, `fly.toml` and `.dockerignore` were written and the server was run from exactly the files the image copies (production install only, clean environment, real `pg` driver against a test Postgres: `/health` ok, `/classic` served, sign-in answered, about 84 MB memory). **The image itself has never been built and never run on Fly** (no Docker or Fly account was available where this was prepared). You will be the first to run it. If a step fails, send me the message.

## Cost (check the live price list: fly.io/docs/about/pricing)
| Item | Roughly |
|---|---|
| 1 machine, `shared-cpu-1x`, 256 MB, always on | about US$2 per month |
| Shared IPv4 / IPv6 address | free |
| Volume, extra machines, dedicated IP | **not used** (the database is Supabase; one machine is enough; do not run `fly ips allocate-v4`, it costs extra) |
| Supabase | your existing plan |

There is no free tier for new Fly accounts, and the machine must never stop (the mirror runs on a timer inside it), so this is a fixed monthly cost. Cheaper-than-this options mean sleeping machines, which would break the mirror.
**If it runs out of memory** (the Fly dashboard shows "out of memory" restarts; measured idle use is ~84 MB, real use with your data is not measured): `fly scale memory 512` (about US$1 more per month), and raise `--max-old-space-size` in `server/Dockerfile` to `400`.

## One-time set-up (about 15 minutes)
1. **Install the Fly tool and sign in** (needs a card on file):
   ```
   brew install flyctl
   fly auth signup        # or: fly auth login
   ```
2. **Create the app, without deploying** (from the project root, the folder containing `fly.toml`). Pick your own name; names are global:
   ```
   cd /Users/sanchitpandey/Work/VGS-Siddhant
   fly launch --no-deploy --copy-config --name vgs-flow-yourcompany --region bom
   ```
   If it asks to tweak settings or add a database/Redis, answer **No**. It must keep `primary_region = "bom"` and the machine size from `fly.toml`.
3. **Load the secrets** from your existing `server/.env`, without printing them. Only these names are copied (not `PORT`, which Fly sets itself):
   ```
   grep -E '^(DATABASE_URL|DATA_KEY|SYNC_SECRET|MIRROR_SECRET|MIRROR_URL)=' server/.env | fly secrets import --stage
   ```
   Then the two public addresses (use your real app name; add your own domain later if you have one):
   ```
   fly secrets set --stage APP_URL=https://vgs-flow-yourcompany.fly.dev CORS_ORIGIN=https://vgs-flow-yourcompany.fly.dev
   ```
   `DATA_KEY` must be the same key the database was set up with (it seals bank account numbers; losing it means they cannot be read). `MIRROR_URL` may still be empty now; see "Switching on the Google Sheets sync" below.
4. **Deploy** (one machine only):
   ```
   fly deploy --ha=false
   ```
   (`--ha=false` stops Fly creating a second machine, which you would pay for. Two copies would also be safe for data, but not needed.)
5. **Check it:**
   ```
   fly status
   curl https://vgs-flow-yourcompany.fly.dev/health        # {"ok":true}
   fly logs                                                  # look for "VGS FLOW API listening"
   ```
   Open `https://vgs-flow-yourcompany.fly.dev/` (the original interface) and sign in as `vgsipltool@gmail.com`. Then open a few screens. They should open in about a second, much faster than from your laptop, because server and database are both in Mumbai.

## Switching on the Google Sheets sync
Do Part A of `sheets-sync/README.md` once. **One Apps Script project covers all seven spreadsheets** (their ids are built into `SheetMirror.gs`). Then:
1. Put the web app address (`…/exec`) into the server: `fly secrets set MIRROR_URL='https://script.google.com/macros/s/…/exec'` (this restarts the server; the log says "Google Sheets mirror ON").
2. In the Apps Script project, set the script property `SYNC_URL` to `https://vgs-flow-yourcompany.fly.dev/sync/sheets`, then follow Part B (`sheetSyncDryRun`, `sheetSyncNow`, `sheetSyncInstall`).

## Everyday commands
| Need | Command |
|---|---|
| See what the server prints | `fly logs` |
| Restart | `fly machine restart` (get the id from `fly status`) |
| Update after a code change | `fly deploy --ha=false` |
| Change a setting | `fly secrets set NAME=value` (restarts the server) |
| Run a tool inside the server (for example move ownership) | `fly ssh console -C "node tools/set-super-admin.cjs --email … --move"` |
| Stop paying | `fly apps destroy <name>` (the database and sheets are untouched) |

## Things to know
* **Never commit or upload `server/.env`.** `.dockerignore` keeps it out of the image; secrets live only in Fly's secret store.
* **Single machine = brief downtime on each deploy** (a few seconds while it restarts). Fine for a factory team; do deploys outside shift peaks.
* **Rotate the database password** that was pasted in chat earlier: Supabase → Project Settings → Database → reset password, update `DATABASE_URL`, then `fly secrets set DATABASE_URL=…`.
* **Region matters:** keep both the app and the database in the same region (Mumbai). Moving either one makes every screen several times slower.
* Not on Fly? The same `server/Dockerfile` works on any host that runs containers (AWS Lightsail Mumbai, DigitalOcean BLR1, a small VPS). The server needs an always-on process, so not Vercel (see `server/README.md`).
