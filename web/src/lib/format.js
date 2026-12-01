/* Display formatting. Ported unchanged from src/js/47-home.js and src/js/00-util.js (default display preferences:
   "17 Nov 2026" dates, Indian digit grouping). Blank is never zero: null / undefined show as an em dash. */

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const uiDate = (y, m, d) => d + ' ' + MON[+m - 1] + ' ' + y;

export const fmtDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? uiDate(m[1], m[2], m[3]) : '—'; };
export const fmtTs = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || ''); return m ? uiDate(m[1], m[2], m[3]) + ', ' + m[4] + ':' + m[5] : '—'; };

export const ccN = (v, d) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d || 0, maximumFractionDigits: d === undefined ? 2 : d }));

/** Rupees in Indian style: Crore and Lakh with two decimals, plain grouping below a lakh. Excel keeps the exact rupee value. */
export const ccInr = (v) => {
  if (v === null || v === undefined) return '—';
  const n = Number(v);
  return n >= 1e7 ? '₹' + (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? '₹' + (n / 1e5).toFixed(2) + ' L' : '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
};
export const ccInrFull = (v) => (v === null || v === undefined ? '—' : '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const ccMonthLabel = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
