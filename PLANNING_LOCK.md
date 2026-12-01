# Planning & Schedule — temporary lock

**State: Disabled by default.** Nothing was deleted: code, the seven Planning tabs and all historical planning records are kept as they are.

## What is locked
- Sidebar shows "Planning & Schedule" with a lock icon and a "Temporarily Disabled" label. It does not expand or open. Both subtabs (Order Planning, Weekly Production Schedule) are unreachable; `#plan/...` URLs show a "temporarily disabled" notice.
- **Backend gate:** in `VGS.handle`, every `plan.*` request returns `MODULE_DISABLED` for every role, including the Super Admin, unless the setting `module_planning` is `on`. Direct API calls cannot bypass it.
- `meta.get` returns `planning_enabled:false` and drops `plan.*` from `can`, so the UI hides planning features, notifications and workflow restrictions.

## Disconnected from other modules
- Sales Orders, RM, Resin, Cutting, Packing, Dispatch and Finished Goods never required a planning reference; none is asked for now. No queue entries, weekly schedules, handovers or planned dates are created.
- `orders.fulfilment`, Home / Command Centre, Production Dashboard, Sales Dashboard and Order Status derive real produced / cut / packed / dispatched figures **without reading or writing any Planning tab**. Planning KPIs, planned columns, schedule widgets and "Awaiting planning" wording are hidden (the label becomes "Awaiting production").
- `PL.ensure` (schema upgrade) does nothing while off, so no Planning tab is touched or created at runtime.

## Re-activation (Super Admin only)
Settings → Modules → Planning & Schedule → Enable / Disable (`modules.set`, `modules.check`).
Enable runs a read-only schema check of the Planning tabs, requires a reason and confirmation, and is audited (`MODULE_ENABLED` / `MODULE_DISABLED`). **No plans are generated for past orders**; planning picks up from the existing records only.
Setup (`setupAll`) still creates the Planning tabs on a new spreadsheet; that is a one-time setup action, not a runtime write. A deployment without a Planning spreadsheet tab still runs every other department.

## Tests
- `tests/planning-lock.test.js` (unit, 6): default off; all plan.* blocked for every role; Sales Orders and fulfilment work with no Planning-tab writes; Super-Admin-only switch; enable/disable audited with no retroactive plans; history unchanged across a cycle.
- `tests/planning-lock-e2e.js` (browser, 16): locked row, no expand, blocked URLs and raw API, Home / Production dashboard clean, Settings → Modules, non-admin cannot enable, enable then screen opens.
- Legacy planning tests switch the module on in `tests/helpers.js` (`boot({planning:false})` or `VGS_PLAN=off` keeps it off). Running the unit suite with `VGS_PLAN=off`: all non-planning tests pass; only the 29 tests that exercise Planning itself fail, as expected.

## Not tested / limits
Runs only against the in-memory Sheets simulator, never real Google Sheets. Resin / Cutting / Packing / Dispatch / FG / RM are verified by their existing suites run with Planning off, not by new dedicated "no planning" scenarios.
