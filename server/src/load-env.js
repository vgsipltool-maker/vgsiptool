'use strict';
/* Reads server/.env (KEY=value per line) into process.env. Real environment variables win. The file is for local use and is never committed (.gitignore). */
const fs = require('fs'), path = require('path');
const file = path.join(__dirname, '..', '.env');
// Tests set VGS_NO_ENV_FILE so they can never pick up real settings (database, secrets).
if (!process.env.VGS_NO_ENV_FILE && fs.existsSync(file)) fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line); if (!m || /^\s*#/.test(line)) return;
  let v = m[2]; if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
});
