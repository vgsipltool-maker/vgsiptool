'use strict';
/* ---------- extra icons and the icon KPI card used on every dashboard-style screen (UI-001) ---------- */
Object.assign(ICONS, {
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  list: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  draft: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  hourglass: '<path d="M6 2h12M6 22h12M7 2v4a5 5 0 0 0 2 4l3 2-3 2a5 5 0 0 0-2 4v4M17 2v4a5 5 0 0 1-2 4l-3 2 3 2a5 5 0 0 1 2 4v4"/>',
  checkc: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>', xc: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
  rupee: '<path d="M6 4h12M6 9h12M6 4c6 0 8 2 8 5s-2 5-8 5l8 6"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  flask: '<path d="M9 3h6M10 3v6L4 19a2 2 0 0 0 1.7 3h12.6A2 2 0 0 0 20 19l-6-10V3"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1z"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>', qr: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/>',
  more: '<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>', check: '<path d="M5 12l5 5 9-10"/>',
  menuleft: '<path d="M3 6h18M3 12h12M3 18h18"/>', wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  factory: '<path d="M2 21V9l6 4V9l6 4V5h4v16zM6 17h2M12 17h2M18 17h0"/>', file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>'
});
/** Icon KPI card: icon tile on the left, label / figure / note on the right. `tag: 'button'` makes it clickable. */
function kpiCard(o) {
  const tag = o.tag || 'div';
  return '<' + tag + (tag === 'button' ? ' type="button"' : '') + ' class="kc ' + (o.cls || '') + '"' + (o.attrs ? ' ' + o.attrs : '') + '><span class="kic ' + (o.tone || '') + '">' + icon(o.icon) + '</span><span class="kt"><span class="kl dl">' + esc(o.label) + '</span><span class="kv2 dq"><b>' + o.value + '</b>' + (o.unit ? '<span class="ku">' + esc(o.unit) + '</span>' : '') + '</span>' + (o.note ? '<small class="kn">' + esc(o.note) + '</small>' : '') + '</span></' + tag + '>';
}
/** ₹ amount in the compact Indian style the dashboards use (₹ 1.26 Cr, ₹ 4.20 L, ₹ 54,600). */
function inrShort(n) { n = Number(n) || 0; const a = Math.abs(n); if (a >= 1e7) return '₹ ' + (n / 1e7).toFixed(2) + ' Cr'; if (a >= 1e5) return '₹ ' + (n / 1e5).toFixed(2) + ' L'; return '₹ ' + inr(n, 0); }
