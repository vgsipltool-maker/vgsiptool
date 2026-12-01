# Production & Reports › Daily Resin Report

Actual daily resin production, the raw material it used, efficiency ratios, a register, reports, and stock posting. It is **not** a planning module. Only the Daily Resin Report is built; Production Dashboard, Daily Cutting Report, Packing Report and Dispatch Report are shown in the sidebar as “soon” and have no screens.

## What changed
| | |
|---|---|
| New | `backend/ProdResin.gs`, `src/js/86-prod-resin.js`, `tests/prodresin.test.js`, `tests/prod-resin-e2e.js`, this file; 15 CSS lines appended to `src/styles.css`. |
| Edited, additively | `backend/RMConsumption.gs` (4 hooks, below), `tests/helpers.js` and `build-preview.js` (the new file in their lists). |
| Test assertions updated | `tests/e2e.js`, `tests/rm-e2e.js`, `tests/preview.js`: the sidebar now has three groups, not two (and Stores sees two). Nothing else in them changed. |
| Not touched | Sales, RM Master, Inwards, Issue, Stock, Dashboard screens and code; Material Consumption screen (`84-rm-consumption.js`). Verified by SHA-256 against a baseline taken before the work. |

**The four `RMConsumption.gs` hooks** (all no-ops when the new file is absent): it exposes its posting internals as `VGS.RMC.core`; the record drawer also lists the Sales Orders linked to a Resin entry; a record posted from a Resin entry cannot be reversed from the Consumption screen (reverse the entry instead, so the two never disagree); the Shift filter also offers shifts present in the data (Day / Night).

## How it works
- **Entry ID** is system-generated (`RPE-YYYY-NNNN`). There is no Block ID field. Several entries per date, line and shift are allowed.
- **Statuses:** Draft → Submitted → Verified, plus Returned (to Draft), Cancelled and Reversed. **Draft and Submitted never move stock.**
- **Verify** (Admin or Planning, and never the person who entered or submitted it) creates one Verified record in the existing Material Consumption tables (`source_ref` = Entry ID) and posts it through the existing idempotent routine: Resin-department stock and company stock fall once, ledger rows are written, and the Material Consumption report picks it up. Verifying again, or after a reload, deducts nothing more. Stock gone before verification is refused; stock can never go negative.
- **Correction** = audited **Reverse** (reason required; stock restored, entry stays on file as Reversed, leaves the totals), then **Copy as a correction** to enter the right figures as a new entry that points back at the original.
- **Material lines** (Resin, Hardener, Colour, Glue, Paper) are chosen from RM & Supplier Master by category. Type/grade, supplier/company and GSM are prefilled and editable; the entry stores the master ID **plus the values actually entered**; the master is never changed. A material not in the master cannot be entered (register it in RM & Supplier Master first). Each line names a batch held by the Resin department; its available stock is shown.
- **Blank is not zero.** Block Quantity, Ready CBM and each material KG are stored as empty cells when not entered (plus a flag), shown as “—”, exported as empty, and never counted as 0. A typed 0 is a real 0. A category not used simply has no lines.
- **Ratios:** per CBM = total KG ÷ total Block CBM of the period (not an average of per-entry ratios). Glue and Paper per CBM divide by the CBM of the entries that used that material. No Block CBM or none used → N/A, never a division by zero. Each entry’s CBM is counted once however many lines it has.
- **Week** = ISO 8601 (Monday first); the week-year is stored too, so 1 Jan 2027 is week 53 of 2026.
- **Sales Orders are optional**, linkable now or later (also after verification, audited, no stock effect), one or many, with an optional CBM each. Production Purpose (Order / Stock / Sample / Trial & R&D / Replacement & Rework / Other) is independent of the links.
- **Roles.** View: Admin, Stores, Planning, Viewer. Record, submit, return, cancel, link orders: Admin, Stores, Planning. Verify and reverse, and edit Production Lines: Admin, Planning. Scrap definition: Admin only. Sales: no access.

## Open question: Scrap %
Not calculated. The operational definition has not been confirmed, so no formula is enforced and Scrap % shows “—”. One candidate is built in and switched off: **(Block CBM − Ready CBM) ÷ Block CBM × 100**, only when Ready CBM was entered. An Admin can switch it on under *Settings* once the factory confirms it (audited). Until then nothing is assumed.

## Deviations you should know about
1. Shifts are **Day / Night**, as specified. Material Consumption’s manual entry still uses Shift A/B/C/General; both appear in its filter.
2. No “controlled authorised exception” for a material missing from the master; the entry is refused with a message pointing to the master. (A silent master record is never created.)
3. GSM is not a master field. It is prefilled only when the supplier specification text states it (for example “120 GSM”); otherwise blank.
4. The register header “Resin” is the master name; “Resin Type” is the type/grade snapshot entered on the line.
5. There is no Production role. Stores, Planning and Admin record; Admin and Planning verify; the verifier must differ from the recorder and submitter, so a single-user deployment can record but not post.
6. Production lines are built from Settings plus lines already used in Material Issue or entries (no line master exists).
7. An entry with no material lines can be verified; it records production only and moves no stock.
8. Stores now also sees the Production & Reports group (it records entries).
9. Save & Submit saves the draft first and then submits, so a submit-time problem (for example a batch no longer in stock) never loses what was typed.
10. In the preview build downloads are off; Export CSV copies to the clipboard.

## Entry form redesign (12 Nov 2026)
The **New Resin Production Entry** drawer was rebuilt as one compact screen. Only `src/js/86-prod-resin.js` (the form, plus a Hardener / CBM register column), `backend/ProdResin.gs`, the appended `prr-entry` CSS and the resin tests changed. No other module or screen was touched.

**Form.** Production Details in one row (Date, Shift, Line, Resin Type, Flute, Purpose; month and week are a small derived hint). Production Output (Block CBM, Block Quantity, Ready CBM, Scrap %). One Excel-style table with four groups: Resin (type, KG), Hardener (KG), Paper (company, GSM, KG), Glue (supplier, KG). A **Calculated** panel shows two rows of read-only cards that update as you type, with Total RM KG and Total RM / CBM highlighted. Optional Remarks. Footer: Cancel, Save Draft, Submit Entry. Colour, Add Material, Sales Orders and Internal Reference are no longer on the form.

**Rules.**
- *Blank is not zero.* A blank quantity is not stored. A typed 0 is stored as a real zero and shows 0.00 but has no per-CBM figure.
- *N/A.* Every ratio is N/A when Block CBM is blank or 0 and when that material was not entered or is 0. The server also refuses Block CBM of 0.
- *Total RM KG* = Resin + Hardener + Glue + Paper. Colour is not counted.
- *Server check.* `prod.resin.save` recomputes every figure (`PR.calcOf`) and returns it. The register, report, KPI cards and CSV/Excel exports use the same rules (new column: Hardener / CBM).
- *Scrap %.* Shows "Pending Configuration" until an Admin confirms the formula in Settings. No formula is invented.
- *Stock.* Save Draft and Submit never move stock. On Verify (a different person from the creator and submitter) the server takes each material from the Resin department's stock **oldest batch first**, spanning batches if needed. The form has no batch picker. Verify is still refused if the stock is short.
- *Edits.* Every changed field and material line writes an audit row with its original and new value, who changed it and when (`RES_FIELD`, shown in the entry history). The original "Draft edited" row is kept.
- *Existing entries.* Colour lines, extra lines and Sales Order links on old entries are kept exactly as recorded when such an entry is edited. They are not shown on the form.

**Tests.** `tests/prodresin.test.js` 17/17 (new: P15 auto batch allocation, P16 calculations, P17 edit history). `tests/resin-entry-e2e.js` (new, 33 checks): regular resin with hardener, red resin without hardener, different paper companies and GSM, different glue suppliers, blank vs zero, Block CBM changes, draft saving, verify and stock deduction, calculation accuracy against the reference figures. `tests/prod-resin-e2e.js` and `tests/resin-redesign-e2e.js` were updated to the new form.

**Not verified.** Everything above ran against the in-memory Google mock and the browser preview. Persistence to a real Google Sheet on the live Apps Script backend (item 10 of the brief) has **not** been checked and needs a deployed copy.

## Evidence
`tests/prodresin.test.js` 14/14 in both file orders (install and roles, masters, ids, blank-vs-zero, ISO weeks, validation, snapshots leave the master untouched, no stock before verification, exactly-once posting, Consumption report receives it, reversal and correction, stock-gone refusal, order links, aggregate ratios and filters, scrap off by default, lines, reads change nothing). `tests/prod-resin-e2e.js` 73 browser checks. Existing suites unchanged and green: sales 26, rm 12, rmstock 9, rmcons 10; e2e 80, rm-e2e 57, rm-stock-e2e 70, rm-cons-e2e 76; preview 33.
