'use strict';
/* node build.js -> backend/Index.html : the single page Apps Script serves. Bundles the shared rules (Core.gs: validation and CBM maths, so the browser and the server can never disagree), the QR encoder and the app code. */
const fs = require('fs'), path = require('path');
const rd = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
const css = rd('src/styles.css');
const mods = fs.readdirSync(path.join(__dirname, 'src/js')).filter((f) => /\.js$/.test(f)).sort().map((f) => rd('src/js/' + f)).join('\n');
const fonts = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap">';
const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VGSIPL Sales</title>\n' + fonts + '\n<style>\n' + css + '\n</style>\n<script>/*__BOOT__*/</script></head>\n' +
  '<body><div id="root"></div><div id="printroot"></div>\n<script>\n' + safe(rd('backend/Core.gs') + '\n' + rd('src/vendor/qr.js') + '\n' + mods) + '\n</script></body></html>\n';
fs.writeFileSync(path.join(__dirname, 'backend/Index.html'), html);
console.log('backend/Index.html', (html.length / 1024).toFixed(0) + ' KB');
