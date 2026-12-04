> **Changed 2026-11-21:** members are now added **directly** by the Super Admin (role/template, permissions and a password the owner sets); they sign in at once. The invitation email and one-time activation code are no longer used by the screen, and the owner can set a member's password (actions `access.users.create` and `access.users.setPassword`). Everything else below (one owner, default deny, server-side enforcement, audit) is unchanged.

# VGS FLOW — Super Admin controlled, email-based access

*Status: built and tested against the in-memory simulator of Google Sheets. **Not yet verified against the real deployed Apps Script backend** (see "Before production").*

## What it does
| Requirement | How |
|---|---|
| Super Admins | `Users.is_super`. The first administrator is marked automatically. Additional Super Admins can be added with `designateSuperAdmin(email,'ADD')`; `MOVE` remains available when ownership must be transferred (see ADMIN_GUIDE §3a). |
| Only Super Admin manages access | Every `access.*` action, `users.save`, `users.list`, repairs and `system.status` are Super-Admin-only on the server. |
| Invitation-only, verified email | Account is created as *Invited* with a 72-hour one-time code (stored hashed) sent by email. Activating with the code proves the mailbox; the person then sets a password. No self-registration; no password exists until activation. |
| Lockout / sessions | 5 wrong passwords (or 5 wrong activation codes) lock for 15 minutes. Sessions last up to 6 h idle and are re-checked against the user record on every request. |
| Permission tree | `backend/Access.gs` `MODULES`: every sidebar screen, with only its meaningful levels (View, Create, Edit, Export/Download, Cancel/Reverse). Default deny. |
| Backend enforcement | `VGS.handle` → `VGS.ACC.allowed(user, action, payload)` for **all 177 handlers**; test A1 fails if any handler is unclassified. Create vs Edit on shared save endpoints is decided from the payload (new vs existing record). |
| Prompt revocation | Permissions and status are read on every request, so changes apply to live sessions on their next call. |
| Sidebar / direct URL | Sidebar and route guard use the same grants; forbidden hash routes show "No access". The server refuses the API call regardless. |
| Templates | `Access_Templates` table + 5 built-in starters. Applying a template only fills tick boxes. |
| Audit | `USER_INVITE`, `USER_ACTIVATED`, `USER_SUSPEND/DEACTIVATE/ACTIVATE`, `PERM_ADD/CHANGE/REMOVE` (before → after), `TEMPLATE_SAVE/DELETE`, `PERMS_MIGRATED`, `UNAUTHORIZED_ATTEMPT`, `SUPER_ADMIN_*`. Same hash chain as all other audit rows (`audit verify`). |
| Existing users | Stay on their old role until the Super Admin presses *Convert*. Conversion grants a (screen, level) only if the old role could call every action filed there; shared helper actions the role could not call are kept blocked (`_deny`). Test A2 proves no role gains anything; Viewer/Stores/Planning each lose 5–7 actions (mostly shared helpers and a few edit actions where the old role was only partly allowed; the test prints the counts) and the Super Admin can re-grant them. |

## Tests
`node --test tests/*.test.js` (222 pass) includes `tests/access.test.js`:
A1 every action classified · A2 conversion never broader · A3 invite→activate, replay refused · A3b expiry, lockout, email failure · A4 one-screen user isolated · A5 view-only cannot create/edit/export/cancel · A5b create vs edit split · A6 direct API bypass / ordinary Admin refused · A7 deactivate/suspend on a live session · A8 permission change on a live session · A9 Super Admin cannot be deleted/demoted/suspended · A10 concurrent employees, no leakage · A11 audit coverage incl. denied attempts · A12 templates · A13 View-implied · A14 migration.
`node tests/access-e2e.js` (browser, 22 checks): invite and activation from the emailed link, uninvited sign-in refused, limited sidebar, direct-URL block, API refusal, download block without Export, confirmation before removing access, live-session revoke, deactivation, activity log.

## Known limits (stated plainly)
1. **Exports/downloads** (CSV, Excel, PDF) are built in the browser from data the person is allowed to *read*. The Export level blocks the download button path, but the server cannot stop someone who may read a screen from copying its data. Reading is what the server gates.
2. **Shared helper endpoints** (e.g. customer list used by Sales Orders, New Sales Entry, Planning) are reachable from any of the screens they serve.
3. `Role` remains as an internal tier used for conversion and for a few business rules; it grants nothing once the person has individual permissions. Admin accounts cannot be created from the app.
4. The sign-in email depends on Google `MailApp` (daily quota; 100/day on consumer accounts). If sending fails the account stays *Invited* and *Resend invite* is offered.
5. Super Admin recovery requires access to the owning Google account — by design.

## Before production
Deploy to a staging copy of the Sheet and confirm with real accounts: (a) the invitation email arrives and the link opens the activation page; (b) an uninvited email cannot sign in; (c) a one-screen employee sees only that screen; (d) deactivating a person logs them out on their next click; (e) `access.migrate` on your real users. None of this has been run against real Google services from the development environment.
