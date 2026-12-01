# VGS FLOW — web app (Vite + React)

A React front end for VGS FLOW. It talks to the **VGS FLOW API server** (`../server`, the business rules on Supabase / Postgres); every rule, permission, total and ID stays on the server. The original full interface (`backend/Index.html`, served by the same server at `/classic`) is untouched and keeps working, so use it for every screen this app does not cover yet.

**Status: first version.** Verified in a real browser against the API server on PostgreSQL (embedded). **Not yet run against a live Supabase project** (see "Live check" below).

## What is in this version
| Area | State |
|---|---|
| Sign-in, sign-out, session (6 h idle, re-checked by the server on every request) | done |
| Forced password change after first sign-in | done |
| Shell: sidebar (Home · Sales · Planning (locked) · Raw Material · Production · Packing · Dispatch · Finished Goods · Refresh · Settings · Collapse), top bar, breadcrumb, user menu, phone drawer | done |
| Permissions: sidebar and route guard use the server's `meta.get` grants (same rules as the original) | done |
| **Home › Command Centre** (all cards, month picker, Refresh, Export Excel with 7 sheets, Download PDF) | done |
| Sales, Raw Material, Production, Packing, Dispatch, Finished Goods screens | **not moved yet** — the sidebar lists them; opening one shows an honest "Not available in this version yet" page |
| Settings, Appearance & Theme, User & Access Management, invitation activation links, global search, notifications, QR order deep link | not moved yet |

The look is the original: `main.jsx` imports the existing `../src/styles.css`, and the React components use the same class names.

## Run it (development)
```
cd server && npm install && PGLITE=1 node src/index.js      # terminal 1: the API server on an embedded Postgres, http://localhost:8787 (prints a demo login)
cd web && npm install && npm run dev                           # terminal 2: http://127.0.0.1:5173   (/api is forwarded to the server)
```
Sign in with the demo administrator the server prints (you are asked to change the password). Data lives in memory only. To use a real database, start the server with `DATABASE_URL` set instead (see `../server/README.md`).

## Tests
```
npm test                                   # 35 unit/component tests (format, access rules, navigation, API client, xlsx writer, Command Centre, shell, sign-in)
node scripts/make-fixtures.cjs             # regenerates src/test/fixtures from REAL backend answers (home.month, meta.get)
node e2e/smoke.cjs [shots-dir]             # 42 browser checks against the API server on PostgreSQL (see header of the file for what it needs)
node ../server/test/classic-ui-smoke.cjs   # (from web/) the original interface on the same server
```
The browser test needs Playwright + Chromium (`NODE_PATH` as in the main README) and `python3` with `openpyxl` for the `.xlsx` check.

## Deploy
1. Deploy the API server and database as described in `../server/README.md`.
2. **Same address (simplest):** `npm run build`, then run the server with `STATIC_DIR=../web/dist`. The app calls `/api` on its own address; no setting is needed.
3. **Separate hosting:** `VITE_API_URL=https://your-api-address/api npm run build`, host `dist/` on any static host, and put that address in the server's `CORS_ORIGIN`.
4. The browser sends the request as `text/plain` (no CORS preflight); the token travels in the body, never in the URL.
5. Until this app also reads QR links (`?order=`) and invitation links (`?activate=`), set the server's `APP_URL` to the `/classic` address so those links keep working.

## Live check (what has not been seen)
- The app against a **real Supabase-backed server** over the internet: sign-in, forced password change, lock-out after 5 wrong passwords, session expiry.
- Command Centre against real data: figures equal what the database holds; Excel downloads and opens; "Download PDF" opens the print dialog.
- Response time with real data volumes.

## Security notes
- The browser is never trusted. This app repeats permission checks only to shape the screen; the server refuses everything not allowed.
- The API server runs the same rules as before, so sessions, permissions and the sign-in lock-out are identical. Set `CORS_ORIGIN` to your web app address in production; the session token is the only credential.
- The session token is kept in `sessionStorage` (cleared when the tab closes), exactly like the original page. No business data is stored in the browser.
- `npm audit`: 0 issues in what ships (`--omit=dev`). 6 issues in development tooling only (esbuild dev server, vitest internals); do not expose `npm run dev` to a network.

## Layout
```
src/api/client.js        server calls (same JSON as the original page)
src/state/session.jsx    who is signed in, meta.get, login / logout
src/lib/                 access rules, navigation, formatting, xlsx writer, icons, hash routing
src/components/          Login, Shell (sidebar + top bar), Toasts, Field
src/pages/               CommandCentre (+ cc/parts, cc/exports), PasswordPage, PendingPage
src/legacy/              nav / icons / logo captured from the original page (node scripts/extract-legacy.cjs)
src/test/fixtures/       real backend answers used by the tests
```
Moving the next module (suggested order: Sales, then Raw Material, Production, Packing, Dispatch, Finished Goods): add its page under `src/pages/`, route it in `App.jsx`, port its tests. The backend does not change.
