'use strict';
/* The database schema = every file in supabase/migrations, in name order. */
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const files = () => fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
module.exports = { dir, files, read: (f) => fs.readFileSync(path.join(dir, f), 'utf8'), schemaSql: () => files().map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') };
