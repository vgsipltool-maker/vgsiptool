/* Global table standard (layout only, never data).
   Every screen draws its own <table>, but they all follow one rule set, applied here once instead of screen by screen:
     - numeric columns (quantities, CBM, rates, money, percentages) are right-aligned, heading and cells together;
     - badge / checkbox / icon-only columns are centred, heading and cells together;
     - names, IDs, descriptions and other text stay left-aligned;
     - long text columns get a sensible minimum width so they do not collapse into a ribbon of one-word lines.
   The classes it sets (ta-r, ta-c, tc-text) are styled in styles.css next to the table tokens. A column can opt out with
   data-al="l|r|c" on its <th>; a whole table with data-noalign (calendars, print sheets). */
(function () {
  'use strict';
  var NUM = /^\(?[-+−–]?\s*(?:₹|Rs\.?)?\s*\d[\d,]*(?:\.\d+)?\s*(?:%|pcs?|CBM|cbm|kg|KG|mm|m|L)?\)?$/;
  var PLACE = /^[—–\-−\s]*$/;
  var IDISH = /(^#$|\bid\b|\bno\.?$|number|\bcode\b|\bref|phone|mobile|gst|\bpin\b|batch|\blot\b|\bsr\b|s\.no|year|version)/i;
  var BADGE = '.pill,.badge,.chip,.tag,.st,input[type=checkbox],input[type=radio],svg,.ico,.dot';
  var SKIP = '.printdoc,.pk-print,.pln-pv,.pln-pt,.pln-dpt,.pln-cal,[data-noalign]';
  var pending = new Set(), queued = false;

  function textOf(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }
  function kind(td, thLabel) {
    if (td.querySelector('input:not([type=checkbox]):not([type=radio]),select,textarea')) return 'in';
    var tx = textOf(td);
    var btns = td.querySelectorAll('button,.btn,a.btn');
    if (btns.length) { var bt = 0; btns.forEach(function (b) { bt += textOf(b).length; }); if (bt >= tx.length - 1 && bt > 3 * btns.length) return 'act'; if (bt >= tx.length - 1) return 'c'; }
    if (!tx) return td.querySelector(BADGE) ? 'c' : 'n';
    if (PLACE.test(tx)) return 'n';
    var b = td.querySelector(BADGE);
    if (b) { var bl = 0; td.querySelectorAll('.pill,.badge,.chip,.tag,.st').forEach(function (x) { bl += textOf(x).length; }); if (bl >= tx.length - 1) return 'c'; }
    var cs = td.classList;
    if (cs.contains('num') || cs.contains('right') || cs.contains('ta-r') || td.style.textAlign === 'right') return 'r';
    if (cs.contains('ta-c') || td.style.textAlign === 'center') return 'c';
    if (cs.contains('act')) return 'act';
    var al = getComputedStyle(td).textAlign;
    if (al === 'right' || al === 'end') return 'r';
    if (al === 'center') return 'c';
    if (NUM.test(tx) && !IDISH.test(thLabel || '')) return 'r';
    return 'l';
  }

  function lineCount(el) { var r = document.createRange(); r.selectNodeContents(el); var tops = {}; Array.prototype.forEach.call(r.getClientRects(), function (q) { if (q.width > 1) tops[Math.round(q.top / 4)] = 1; }); return Math.max(1, Object.keys(tops).length); }
  var IDRE = /\b[A-Z]{2,6}(?:-[A-Z0-9]{1,8}){1,5}\b/g;
  /* an ID such as VGS-SO-2026-0001 is one token: wrap it so a narrow column can break between words but never inside the ID */
  function protectIds(td) {
    var w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, null), hits = [], n;
    while ((n = w.nextNode())) { var pe = n.parentElement; if (!pe || pe.classList.contains('nb') || pe.closest('.nb') || /^(SCRIPT|STYLE|TEXTAREA|OPTION|SELECT)$/.test(pe.tagName)) continue; IDRE.lastIndex = 0; if (IDRE.test(n.nodeValue)) hits.push(n); }
    hits.forEach(function (t) {
      var whole = t.nodeValue.trim(); IDRE.lastIndex = 0; var one = IDRE.exec(whole);
      if (one && one[0] === whole && t.parentElement.childNodes.length === 1) { t.parentElement.classList.add('nb'); return; }   /* element holds only the ID: just mark it, keep the DOM as drawn */
      var frag = document.createDocumentFragment(), txt = t.nodeValue, last = 0, m; IDRE.lastIndex = 0;
      while ((m = IDRE.exec(txt))) { if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index))); var sp = document.createElement('span'); sp.className = 'nb'; sp.textContent = m[0]; frag.appendChild(sp); last = m.index + m[0].length; }
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      t.parentNode.replaceChild(frag, t);
    });
  }
  function align(tb) {
    if (!tb.tHead || !tb.tBodies.length || tb.closest(SKIP)) return;
    var hr = tb.tHead.rows[tb.tHead.rows.length - 1]; if (!hr) return;
    var n = hr.cells.length, rows = [];
    Array.prototype.forEach.call(tb.tBodies, function (tbd) { Array.prototype.forEach.call(tbd.rows, function (r) { if (r.cells.length === n && !r.querySelector('[colspan]')) rows.push(r); }); });
    if (!rows.length) return;
    rows.forEach(function (r) { Array.prototype.forEach.call(r.cells, protectIds); });
    var sample = rows.length > 80 ? rows.slice(0, 80) : rows, foot = tb.tFoot && Array.prototype.filter.call(tb.tFoot.rows, function (r) { return r.cells.length === n; }) || [];
    for (var i = 0; i < n; i++) {
      var th = hr.cells[i], forced = th.getAttribute('data-al'), label = textOf(th), cnt = { r: 0, c: 0, l: 0, act: 0, n: 0, 'in': 0 }, total = 0, len = 0, lenN = 0;
      sample.forEach(function (r) { var td = r.cells[i], k = kind(td, label); cnt[k]++; if (k !== 'n') total++; if (k === 'l') { len += textOf(td).length; lenN++; } });
      var col = 'l';
      if (forced) col = forced;
      else if (total && cnt.act / total >= .6) { var a0 = getComputedStyle(sample[0].cells[i]).textAlign; col = a0 === 'right' || a0 === 'end' ? 'r' : a0 === 'center' ? 'c' : 'l'; }
      else if (total && cnt['in'] / total >= .6) col = 'l';
      else if (total && cnt.r / total >= .7) col = 'r';
      else if (total && cnt.c / total >= .7) col = 'c';
      else if (!total && /^(qty|quantity|pcs|cbm|rate|amount|value|total|weight|price)/i.test(label)) col = 'r';
      var set = function (el) { if (!el) return; el.classList.toggle('ta-r', col === 'r'); el.classList.toggle('ta-c', col === 'c'); };
      set(th); rows.forEach(function (r) { set(r.cells[i]); }); foot.forEach(function (r) { set(r.cells[i]); });
      th.classList.toggle('tc-text', col === 'l' && lenN > 0 && len / lenN > 11);
      /* codes and IDs ("VGS-7002", "CUST-0001") are one token: never break them at a hyphen */
      var tok = 0, tot = 0; sample.forEach(function (r) { var x = textOf(r.cells[i]); if (x && !PLACE.test(x)) { tot++; if (!/\s/.test(x) && x.length <= 24) tok++; } });
      var nw = col === 'l' && tot > 0 && tok / tot >= .9; rows.forEach(function (r) { r.cells[i].classList.toggle('tc-nw', nw); });
    }
    /* controlled two-line headings: only when the table would otherwise be wider than its own container, and only for headings
       that can break at a space ("Length (mm)" -> "Length / (mm)"); one-word headings never wrap */
    var cont = tb.closest('.tbl-wrap, .pow-tw') || tb.parentElement;
    Array.prototype.forEach.call(hr.cells, function (th) { th.classList.remove('hd2'); th.style.minWidth = ''; });
    if (cont && cont.scrollWidth > cont.clientWidth + 1) {
      var cand = Array.prototype.filter.call(hr.cells, function (th) { var t = textOf(th); return /\s/.test(t) && t.length <= 32 && (t.length > 11 || /\(.+\)\s*$/.test(t)) && !th.querySelector('i') && !th.classList.contains('tc-text') && getComputedStyle(th).display !== 'none'; });
      var nat = cand.map(function (th) { return th.getBoundingClientRect().width; });   /* single-line width, measured before wrapping is allowed */
      cand.forEach(function (th, k) {   /* never more than two lines: widen the heading until it fits in two, or keep it on one line */
        th.classList.add('hd2'); var w = Math.ceil(nat[k] * 0.62), n = 9;
        do { th.style.minWidth = w + 'px'; w = Math.ceil(w * 1.08); n--; } while (lineCount(th) > 2 && n > 0);
        if (lineCount(th) > 2) { th.classList.remove('hd2'); th.style.minWidth = ''; }
      });
    }
    tb.setAttribute('data-aligned', '1');
    watch(cont, tb);
  }

  var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (es) { es.forEach(function (e) { var c = e.target, w = Math.round(e.contentRect.width); if (c.__w !== undefined && c.__w !== w && c.__tb && c.__tb.isConnected) add(c.__tb); c.__w = w; }); }) : null;
  function watch(cont, tb) { if (!ro || !cont || cont.__tb === tb) return; cont.__tb = tb; ro.observe(cont); }
  function flush() {
    queued = false; var list = Array.from(pending); pending.clear();
    list.forEach(function (tb) { if (tb.isConnected) { try { align(tb); } catch (e) { /* a table that cannot be measured keeps its own alignment */ } } });
  }
  function add(tb) { pending.add(tb); if (!queued) { queued = true; (window.requestAnimationFrame || setTimeout)(flush); } }
  function scan(root) { if (!root || root.nodeType !== 1) return; if (root.tagName === 'TABLE') add(root); else if (root.querySelectorAll) root.querySelectorAll('table').forEach(add); var t = root.closest && root.closest('table'); if (t) add(t); }

  window.tblAlign = function (root) { (root || document).querySelectorAll('table').forEach(align); };
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function (ms) { ms.forEach(function (m) { if (m.type === 'characterData') { var t = m.target.parentElement && m.target.parentElement.closest('table'); if (t) add(t); return; } m.addedNodes.forEach(scan); if (m.target && m.target.closest) { var t2 = m.target.closest('table'); if (t2) add(t2); } }); })
      .observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    scan(document.body);
  }
})();
