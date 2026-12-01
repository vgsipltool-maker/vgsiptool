'use strict';
/* node build-preview.js -> preview/index.html : the whole Sales app plus the real backend files and in-browser stand-ins for Google, as one Artifact page.
   PREVIEW ONLY: data lives in the viewer's browser. The Google Sheets deployment is built by build.js. */
const fs = require('fs'), path = require('path');
const rd = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
const css = rd('src/styles.css');
const mods = fs.readdirSync(path.join(__dirname, 'src/js')).filter((f) => /\.js$/.test(f)).sort().map((f) => rd('src/js/' + f)).join('\n');
const backend = ['Core.gs', 'RMCore.gs', 'Service.gs', 'ServiceSales.gs', 'RMService.gs', 'RMIssues.gs', 'RMStock.gs', 'RMConsumption.gs', 'ProdResin.gs', 'ProdCutting.gs', 'ProdPacking.gs', 'SheetsRepo.gs', 'Code.gs', 'Setup.gs'].map((f) => rd('backend/' + f)).join('\n');
const fonts = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap">';
const be = 'function PV_BACKEND(SpreadsheetApp, PropertiesService, CacheService, LockService, Utilities, ScriptApp, HtmlService, DriveApp) {\n' + backend +
  '\nreturn { apiCall: apiCall, setupAll: setupAll, VGS: VGS };\n}\n';
const js = 'window.__PREVIEW = true; window.__BOOT = { base: "", order: "" };\n' + rd('src/preview/gas-browser.js') + '\n' + be + '\n' +
  rd('backend/Core.gs') + '\n' + rd('src/vendor/qr.js') + '\n' + mods + '\n' + rd('src/preview/preview-ui.js');
const html = '<title>VGSIPL Sales</title>\n' + fonts + '\n<style>\n' + css + '\n</style>\n<div id="root"></div><div id="printroot"></div>\n<script>\n' + safe(js) + '\n</script>\n';
fs.mkdirSync(path.join(__dirname, 'preview'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'preview/index.html'), html);
console.log('preview/index.html', (html.length / 1024).toFixed(0) + ' KB');
