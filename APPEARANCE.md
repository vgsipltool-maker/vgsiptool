# Appearance & Theme (Settings > Appearance & Theme)

One screen controls the look of every department. Screens do not carry their own colours, sizes or spacing: they read CSS variables, and the theme engine (`src/js/02b-theme.js`) sets those variables from a small configuration.

## What can be set
Accent (VGS Turquoise, Deep Teal, Ocean Blue, Slate, Emerald, custom HEX), background intensity (Light / Balanced / Deeper), light / dark / match device, card and sidebar colour, font family (Inter, Roboto, Open Sans, Poppins, System Default), font size, text weight, card depth (Flat / Soft 3D / Elevated), corner radius 0-20 px, layout density, table row density, table header contrast, button and input size.

Every text/background pair the engine produces is checked (>= 4.5:1) and nudged automatically; the screen lists the actual ratios. `tests/theme-contrast.test.js` sweeps 900+ combinations, including awkward custom colours.

## Who can change what, and where it is stored
- **Company default** - administrators only. Saved on the server in the `System_Settings` sheet (keys `theme_company`, `theme_allow_personal`) through `settings.themeSave`; audited like other company settings; delivered to every user by `meta.get`. This is the same mechanism the other company settings use. It has been tested on the Node mock of Google Sheets and in the browser preview; it has not been tested against a live Google Sheet.
- **Personal display** - available to everyone while the administrator leaves "Let employees choose their own display preferences" on. Kept in the browser for that sign-in (same place as Display Preferences). It does not follow the person to another browser or device.
- **Reset to Default** - administrators reset the company look to the built-in one (and re-enable personal choices); everyone can reset their own choices.
- **Preview** - the screen shows a live preview built from the real components. "Preview on the whole app" applies the draft everywhere without saving; it ends on Back, on Save, or on leaving the screen.
- Before sign-in the page uses the look this browser last applied (cached); after sign-in the company default and personal choices are applied.

## Notes
- Printed documents (sales order, weekly plan) keep fixed colours and sizes on purpose.
- Roboto, Open Sans and Poppins are loaded from Google Fonts only when chosen; if a network blocks Google Fonts, the system font stack is used.
- The older Display Preferences theme / row-spacing options still work and now sit on top of the company default ("Company default" is their new first choice).
