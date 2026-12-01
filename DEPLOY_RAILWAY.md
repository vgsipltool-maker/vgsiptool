# Deploy VGS FLOW to Railway (no Docker)

Railway builds Node projects by itself. The files that make it work are at the project root: `package.json` (build + start commands that go into `server/`), `railway.json` (health check, restart policy), `.node-version` (Node 22) and `.gitignore` (keeps `.env` out of anything you upload).

**Status:** the exact build and start commands were run on a clean copy of the project (production install only, clean environment, real `pg` driver against a test Postgres): `/health` ok, `/classic` served, ~94 MB. **Nothing has been run on Railway itself**, and `railway.json` follows Railway's documented format from memory. If Railway rejects it, delete `railway.json` and type the same values in the service Settings (listed in step 5).

**Region:** the database is now in Mumbai. Railway has no Mumbai region (as far as I know; check the region list). Use **Southeast Asia (Singapore)**: roughly 60 ms per database query (estimate, not measured) instead of ~2 ms. For the fastest setup use Fly.io `bom` (see DEPLOY_FLY.md). Screens still work; saves feel slower.

**Cost:** from about US$5 a month (Hobby plan, usage-based; check railway.com/pricing). It must stay on all the time (the Sheets mirror runs on a timer inside the server).

## Steps
1. **Account:** railway.com, sign up, add a card, choose the Hobby plan.
2. **Install the tool and sign in** (from the project root):
   ```
   brew install railway
   railway login
   ```
3. **Create the project:**
   ```
   cd /Users/sanchitpandey/Work/VGS-Siddhant
   railway init            # name it e.g. vgs-flow, choose "Empty project"
   ```
4. **Put the secrets in before the first deploy.** Copy them to the clipboard without printing (this skips `PORT`, which Railway sets itself):
   ```
   grep -E '^(DATABASE_URL|DATA_KEY|SYNC_SECRET|MIRROR_SECRET|MIRROR_URL)=' server/.env | pbcopy
   ```
   In the Railway dashboard: your project → **+ Create → Empty Service** (name it `api`) → **Variables → Raw Editor** → paste → **Update Variables**. Do not deploy yet if it offers to. `DATA_KEY` must be the same key the database was set up with.
5. **Service settings** (dashboard → `api` → Settings):
   * **Region:** Southeast Asia (Singapore).
   * **Replicas:** 1. Leave **Serverless / app sleeping OFF** (it must never sleep).
   * If `railway.json` was not picked up, set: *Build command* `npm run build`, *Start command* `npm start`, *Healthcheck path* `/health`, *Restart policy* Always.
   * **Networking → Generate Domain.** You get `https://something.up.railway.app`.
6. **Add the two public addresses** (Variables): `APP_URL` and `CORS_ORIGIN`, both set to that domain.
7. **Deploy** (from the project root):
   ```
   railway link            # pick the project and the api service
   railway up --service api
   ```
   Watch the build log (**Deployments** tab). It runs `npm run build`, then `npm start`.
   (`railway up` uploads the project folder and skips what `.gitignore` lists, which includes every `.env`. After the first build, glance at the log to confirm no `.env` is mentioned. Prefer GitHub? Make a **private** repo, push the folder, and use **+ Create → GitHub Repo**; the same files work.)
8. **Check it:**
   ```
   curl https://something.up.railway.app/health      # {"ok":true}
   ```
   Open `https://something.up.railway.app/` and sign in as `vgsipltool@gmail.com`. Open a few screens.

## Google Sheets sync
Do Part A of `sheets-sync/README.md` **once** (one Apps Script project covers all seven spreadsheets). Then:
1. Add the web app address as the variable `MIRROR_URL` (Railway redeploys; the log says "Google Sheets mirror ON").
2. In Apps Script set the script property `SYNC_URL` to `https://something.up.railway.app/sync/sheets`, then follow Part B.

## Everyday
| Need | How |
|---|---|
| Logs | dashboard → Deployments → View logs, or `railway logs` |
| Update after a change | `railway up --service api` |
| Change a setting | edit the variable (Railway redeploys) |
| Run a tool (move ownership etc.) | `railway ssh` then `cd server && node tools/set-super-admin.cjs --email … --move` |

## If it runs out of memory
Railway shows crash/restart in the log. The start command caps the JavaScript heap at 400 MB (`package.json`); measured idle use is ~94 MB, real use with your data is not measured. Raise the service's memory limit in Settings if needed.

## Things to know
* **Never commit or upload `server/.env`.** Secrets live in Railway Variables.
* **Rotate the database password** pasted in chat earlier (Supabase → Project Settings → Database), then update `DATABASE_URL`.
* Single instance means a few seconds of downtime on each deploy.
