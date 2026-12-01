'use strict';
/* Writes server/src/mirror-map.json: which Google spreadsheet each table's tab lives in (the same seven spreadsheets the old app used) and their ids.
   Generated from backend/DatabaseRouting.gs through the rules' own routing table, so it cannot drift.   node tools/gen-mirror-map.cjs   (a test checks it is current) */
const fs = require('fs'), path = require('path');
const { boot } = require('../../tests/helpers');
const V = boot({ multi: true }).VGS;
const dropped = ['Posting_Journal', 'Schema_Versions', 'Backup_Log'];   // not carried over to Postgres, so not mirrored either
const tabs = {}; Object.keys(V.SCHEMA).filter((t) => !dropped.includes(t)).sort().forEach((t) => { tabs[t] = { sheet: V.TAB_DB[t] }; });
fs.writeFileSync(path.join(__dirname, '..', 'src', 'mirror-map.json'), JSON.stringify({ sheets: V.DATABASES, tabs }, null, 1) + '\n');
console.log('mirror-map.json:', Object.keys(tabs).length, 'tabs in', Object.keys(V.DATABASES).length, 'spreadsheets');
