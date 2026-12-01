# VGS FLOW layout & alignment standard

One rule set for every screen. Screens do not hand-align columns or set their own paddings; they use the shared table and
tokens below. Everything follows **Settings → Appearance & Theme** (font size `--fs-k`, row density `--row-k`, control heights
`--in-h` / `--btn-h`).

## Tables (`src/styles.css` end block + `src/js/04-tables.js`)
- Heading and cells always share one alignment, set automatically from the cell content:
  - **numbers** (qty, CBM, rates, money, %) → right (`ta-r`, tabular figures, no wrapping)
  - **badges, checkboxes, icon-only buttons** → centre (`ta-c`)
  - **names, IDs, descriptions** → left; ID-like columns are never split at a hyphen (`tc-nw`); text columns get a minimum width (`tc-text`)
  - override per column with `data-al="l|r|c"` on the `<th>`; opt a whole table out with `data-noalign` (calendars, print sheets)
- Headings are one line, `11.5px` uppercase, `.03em` tracking. A heading wraps (max two lines) only when the table would
  otherwise be wider than its own container **and** the heading is long or has a unit in brackets ("Thickness (mm)"). Short headings never wrap.
  A heading with a unit under it is written `Length<i>mm</i>` and is always two lines.
- Header and row heights come from `--tb-head-h` / `--tb-row-h` (dense tables: `.dense`, `.pln-t`, `.pk-t`). Cell padding `--tb-px` / `--tb-py`.
- Wide tables scroll sideways inside `.tbl-wrap` (edge shadows show there is more); the header stays sticky while the list scrolls.
- Adding a table: render `<div class="tbl-wrap"><table class="t">…` (or use `tableHtml()`); do **not** add alignment, padding or font rules for it.

## Type scale
`--fs-min` 11px (nothing smaller on screen) · `--fs-th` 11.5 · `--fs-td` 13 (dense 12.5) · `--fs-label` 12.5 · `--fs-body` 13.5 · h3 14.5 · h2 17 · h1 22.

## Controls, cards, navigation
- Inputs / selects use `--in-h`, buttons `--btn-h` (small `--btn-sm-h`); labels sit above fields; buttons never clip their text.
- Sidebar: one icon size (`--nav-ic` 18px, 20px collapsed), one label size, sub-items indented to the parent label.
- Print sheets keep their own small sizes (they are paper, not screen).

## Checking it
`node tests/layout-audit.js [--widths 1440,1100,800,400] [--only "#fg/report"] [--shots dir] [--json out.json]`
seeds throw-away data, opens every screen (plus add-dialogs, row drawers and validation states) at four widths and reports:
heading/cell alignment mismatches, numeric columns left-aligned, headings wrapping to 3+ lines, clipped cells/headings,
tables overflowing their container, page overflow, uneven card / input / button heights, labels not above fields,
validation text overlapping controls, text under 11px, sidebar icon/indent drift, clipped modals. Exit code 1 when anything is found.
