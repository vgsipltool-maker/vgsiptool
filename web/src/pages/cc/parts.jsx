import { Icon } from '../../lib/icons.jsx';
import { ccInr, ccMonthLabel, ccN, fmtDate } from '../../lib/format.js';

/* The Command Centre cards. Markup and class names follow src/js/47-home.js so the existing stylesheet applies unchanged.
   Nothing is calculated here: every figure comes from the backend action home.month; a section the role may not see arrives as null. */

export const CC_SERIES = [['resin_cbm', 'Resin Production', 'CBM', 'resin', 'Block CBM'], ['cut_cbm', 'Cutting', 'CBM', 'cutting', 'Pad CBM'], ['cut_pcs', 'Cutting', 'PCS', 'cutting', 'Pieces'], ['pack_cbm', 'Packing', 'CBM', 'packing', 'Pad CBM'], ['pack_pcs', 'Packing', 'PCS', 'packing', 'Pieces'], ['disp_cbm', 'Dispatch', 'CBM', 'dispatch', 'Pad CBM'], ['disp_pcs', 'Dispatch', 'PCS', 'dispatch', 'Pieces']];

export const CC_QA = [['New Order', 'plus', 'orders.create', '#sales/new'], ['Material Inward', 'inbox', 'rm.inwards.create', '#rm/inwards/new'], ['Material Issue', 'arrow', 'rm.issues.create', '#rm/issues/new'], ['Resin Entry', 'factory', 'prod.resin.save', '#prod/resin/new'],
  ['Cutting Entry', 'layers', 'prod.cut.save', '#prod/cutting'], ['Packing Entry', 'pack', 'pack.save', '#pack/entry'], ['Dispatch Entry', 'truck', 'disp.confirm', '#dispatch/new']];

const NA = ({ text }) => <span className="cc-na" title="Your account cannot view this figure">{text || 'Not available'}</span>;
const Wrap = ({ href, className, title, children }) => (href ? <a className={className} href={href} title={title}>{children}</a> : <div className={className}>{children}</div>);

function Kpi({ icon, tone, label, value, unit, note, href, where }) {
  return (
    <Wrap href={href} className="cc-k" title={href ? 'Open ' + where : undefined}>
      <span className={'cc-ic ' + tone}><Icon name={icon} /></span>
      <div><span className="cc-kl">{label}</span><b>{value}{unit ? <> <small>{unit}</small></> : null}</b>{note ? <em>{note}</em> : null}</div>
    </Wrap>
  );
}
const AsOf = () => <span className="cc-asof">As of Now</span>;

export function Kpis({ d }) {
  const k = d.kpi, s = d.sections, mo = ccMonthLabel(d.month);
  if (!k) return <div className="cc-kpis"><div className="cc-k cc-wide"><NA text="Sales figures are not available to your account." /></div></div>;
  const na = (v, f) => (v === null ? <NA text="—" /> : f(v));
  return (
    <div className="cc-kpis">
      <Kpi icon="list" tone="t-teal" label="Total Orders" value={ccN(k.total_orders)} unit="Orders" note={'Created in ' + mo} href="#sales/orders" where="Sales Orders" />
      <Kpi icon="hourglass" tone="t-amber" label="Pending Orders" value={ccN(k.pending_orders)} unit="Orders" note={<><AsOf /> · balance still to dispatch</>} href="#sales/orders" where="Sales Orders" />
      <Kpi icon="truck" tone="t-teal" label="Orders Dispatched" value={na(k.orders_dispatched, ccN)} unit={k.orders_dispatched === null ? '' : 'Orders'} note={'Distinct orders with a dispatch in ' + mo} href={s.dispatch ? '#dispatch/register' : ''} where="Dispatch Register" />
      <Kpi icon="rupee" tone="t-green" label="Order Amount" value={ccInr(k.order_amount)} note={'Orders created in ' + mo + ' · excl. GST'} href="#sales/orders" where="Sales Orders" />
      <Kpi icon="send" tone="t-blue" label="Dispatch Amount" value={na(k.dispatch_amount, ccInr)} note={'Dispatched in ' + mo + ' · at order-line rates'} href={s.dispatch ? '#dispatch/register' : ''} where="Dispatch Register" />
      <Kpi icon="layers" tone="t-teal" label="Pending Amount" value={ccInr(k.pending_amount)} note={<><AsOf /> · undelivered value</>} href="#sales/orders" where="Sales Orders" />
    </div>
  );
}

function Stage({ ic, tone, name, big, unit, sub, href, ok }) {
  const cls = 'cc-st ' + tone + (ok ? '' : ' off');
  const body = (
    <>
      <span className="cc-sti"><Icon name={ic} /></span><span className="cc-stn">{name}</span>
      {ok ? <><b>{big} <small>{unit}</small></b>{sub ? <em>{sub}</em> : null}</> : <NA text="Not available" />}
    </>
  );
  return ok ? <a href={href} className={cls}>{body}</a> : <div className={cls}>{body}</div>;
}

export function Flow({ d }) {
  const p = d.production, mo = ccMonthLabel(d.month), sc = p.scrap;
  const stages = [
    <Stage key="r" ic="factory" tone="g" name="Resin Production" big={p.resin ? ccN(p.resin.cbm, 2) : ''} unit="CBM" sub="Block CBM · Verified" href="#prod/resin" ok={!!p.resin} />,
    <Stage key="c" ic="layers" tone="b" name="Cutting" big={p.cutting ? ccN(p.cutting.cbm, 2) : ''} unit="CBM" sub={p.cutting ? '(' + ccN(p.cutting.pcs) + ' pcs)' : ''} href="#prod/cutting" ok={!!p.cutting} />,
    <Stage key="p" ic="pack" tone="v" name="Packing" big={p.packing ? ccN(p.packing.cbm, 2) : ''} unit="CBM" sub={p.packing ? '(' + ccN(p.packing.pcs) + ' pcs)' : ''} href="#pack/report" ok={!!p.packing} />,
    <Stage key="d" ic="truck" tone="o" name="Dispatch" big={p.dispatch ? ccN(p.dispatch.cbm, 2) : ''} unit="CBM" sub={p.dispatch ? '(' + ccN(p.dispatch.pcs) + ' pcs)' : ''} href="#dispatch/register" ok={!!p.dispatch} />,
    <a key="s" className="cc-st m" href="#prod/resin" title={sc.note}>
      <span className="cc-sti"><Icon name="flask" /></span><span className="cc-stn">Scrap</span>
      {p.resin ? <><b>{sc.available ? <>{ccN(sc.pct, 1)}<small>%</small></> : <span className="cc-du">Data Unavailable</span>}</b><em>{sc.available ? 'Weighted, Verified resin' : sc.note}</em></> : <NA text="Not available" />}
    </a>
  ];
  const withArrows = []; stages.forEach((st, i) => { if (i) withArrows.push(<span key={'a' + i} className="cc-arr" aria-hidden="true">›</span>); withArrows.push(st); });
  return (
    <section className="cc-card cc-flow">
      <h2><Icon name="factory" />Production Summary – {mo}</h2>
      <div className="cc-stages">{withArrows}</div>
      <div className="cc-foot">Independent monthly outputs of each department, not the same batches. Resin is block CBM; Cutting, Packing and Dispatch are finished-pad CBM.</div>
    </section>
  );
}

const nice = (m) => { if (m <= 0) return 1; const e = Math.pow(10, Math.floor(Math.log10(m))), f = m / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; };

export function Trend({ d, series, onSeries, tip }) {
  const avail = CC_SERIES.filter((x) => d.production[x[3]]), cur = avail.find((x) => x[0] === series) || avail[0];
  if (!cur) return <section className="cc-card cc-trend"><h2>Production Trend</h2><div className="empty"><b>Not available.</b>Your account cannot view production figures.</div></section>;
  const vals = d.trend.map((x) => x[cur[0]]), max = Math.max.apply(null, vals.concat([0])), top = nice(max), W = 560, H = 190, L = 40, B = 24, T = 8, bw = (W - L - 6) / vals.length;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const label = (v, i) => fmtDate(d.trend[i].date) + ': ' + ccN(v, cur[2] === 'PCS' ? 0 : 2) + ' ' + cur[2];
  return (
    <section className="cc-card cc-trend">
      <div className="cc-th">
        <h2>Production Trend ({cur[2]})</h2>
        <select id="cc-ts" aria-label="Production trend series" value={cur[0]} onChange={(e) => onSeries(e.target.value)}>
          {avail.map((x) => <option key={x[0]} value={x[0]}>{x[1]}{CC_SERIES.filter((y2) => y2[1] === x[1]).length > 1 ? ' — ' + x[2] : ''}</option>)}
        </select>
      </div>
      <svg className="cc-svg" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={cur[1] + ' ' + cur[2] + ' per day, ' + ccMonthLabel(d.month)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}><line x1={L} x2={W} y1={y(top * f)} y2={y(top * f)} className="cc-gl" /><text x={L - 6} y={y(top * f) + 3} textAnchor="end">{ccN(top * f, top < 10 ? 1 : 0)}</text></g>
        ))}
        {vals.map((v, i) => {
          const x = L + 3 + i * bw, h = Math.max(v > 0 ? 1.5 : 0, (H - T - B) * v / top);
          return (
            <g key={i}>
              <rect className="cc-bar" x={x.toFixed(1)} y={(H - B - h).toFixed(1)} width={Math.max(2, bw - 3).toFixed(1)} height={h.toFixed(1)} rx="2" {...tip(label(v, i))} />
              <rect className="cc-hit" x={(L + i * bw).toFixed(1)} y={T} width={bw.toFixed(1)} height={H - T - B} {...tip(label(v, i))} />
            </g>
          );
        })}
        {d.trend.map((x, i) => (i === 0 || (i + 1) % 5 === 0 || i === vals.length - 1
          ? <text key={'t' + i} x={(L + 3 + i * bw + bw / 2).toFixed(1)} y={H - 6} textAnchor="middle">{i + 1} {new Date(x.date + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</text> : null))}
      </svg>
      <div className="cc-foot">{cur[4]} per day · zero-output days are shown as empty · Verified / confirmed records only.</div>
    </section>
  );
}

export function Parties({ d, kind, rank, onRank }) {
  const t = d.top[kind], title = kind === 'order' ? 'Top 3 Parties – Order Wise' : 'Top 3 Parties – Dispatch Wise', ic = kind === 'order' ? 'users' : 'truck';
  if (!t) return <section className="cc-card cc-par"><h2><Icon name={ic} />{title}</h2><NA text="Not available to your account" /></section>;
  const rows = t[rank], max = rows.reduce((m, r) => Math.max(m, r.cbm), 0), qh = kind === 'order' ? 'Order Qty (CBM)' : 'Dispatch Qty (CBM)', ah = kind === 'order' ? 'Order Amount' : 'Dispatch Amount';
  return (
    <section className="cc-card cc-par">
      <div className="cc-th">
        <h2><Icon name={ic} />{title}</h2>
        <select data-rank={kind} aria-label="Rank by" value={rank} onChange={(e) => onRank(e.target.value)}><option value="by_amount">By amount</option><option value="by_cbm">By CBM</option></select>
      </div>
      {rows.length ? (
        <table className="cc-t">
          <thead><tr><th>#</th><th>Party / Customer</th><th className="num">{qh}</th><th className="num">{ah}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.rank + r.name}>
                <td>{r.rank}</td>
                <td><a href="#sales/orders" title="Open the Sales Orders register">{r.name}</a></td>
                <td className="num"><span className="cc-pb"><i style={{ width: (max > 0 ? Math.max(4, r.cbm / max * 100) : 0) + '%' }} /></span><b>{ccN(r.cbm, 2)}</b></td>
                <td className="num">{r.amount === null ? <span className="cc-na" title="Stock dispatch: no order rate to value it at">—</span> : ccInr(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty cc-em"><b>No {kind === 'order' ? 'orders' : 'dispatches'} in {ccMonthLabel(d.month)}.</b></div>}
    </section>
  );
}

const ALERT_ICON = { overdue: 'clock', rm_short: 'layers', pend_dispatch: 'pack', rm_rec: 'bars', verify: 'checkc' };

export function Attention({ d }) {
  return (
    <section className="cc-card cc-att">
      <div className="cc-th"><h2><Icon name="alert" />Attention Required</h2><span className={'cc-cnt ' + (d.attention_items ? 'on' : '')}>{d.attention_items} Item{d.attention_items === 1 ? '' : 's'}</span></div>
      <div className="cc-asof-l">As of Now · independent of the selected month</div>
      {d.alerts.map((a) => {
        const inner = (
          <>
            <span className="cc-ali"><Icon name={ALERT_ICON[a.key]} /></span>
            <span className="cc-alt"><b>{a.title}</b><small>{a.available ? (a.n === 0 ? 'All clear' : a.text) : 'Not available to your account'}</small></span>
            {a.available ? <><span className="cc-n">{a.n}</span><span className="cc-ch">›</span></> : null}
          </>
        );
        const cls = 'cc-al ' + a.level + (a.available ? '' : ' off');
        return a.available ? <a key={a.key} href={a.href} className={cls}>{inner}</a> : <div key={a.key} className={cls}>{inner}</div>;
      })}
    </section>
  );
}

export function Donut({ d, tip }) {
  const k = d.kpi;
  if (!k) return <section className="cc-card cc-don"><h2>Order &amp; Dispatch Overview</h2><NA text="Not available to your account" /></section>;
  const c = k.cohort, tot = c.none + c.part + c.full, R = 54, C = 2 * Math.PI * R;
  const seg = [['Not Dispatched', c.none, 'var(--cc-n)'], ['Partially Dispatched', c.part, 'var(--cc-m)'], ['Fully Dispatched', c.full, 'var(--cc-t)']];
  let off = 0;
  return (
    <section className="cc-card cc-don">
      <h2>Order &amp; Dispatch Overview</h2>
      <div className="cc-dwrap">
        <a className="cc-dsvg" href="#sales/orders" title="Open Sales Orders">
          <svg viewBox="0 0 140 140" role="img" aria-label={'Orders of ' + ccMonthLabel(d.month) + ' by dispatch status'}>
            {tot ? seg.map((s) => { const len = s[1] / tot * C, o = off; off += len; return <circle key={s[0]} r={R} cx="70" cy="70" fill="none" stroke={s[2]} strokeWidth="20" strokeDasharray={len.toFixed(2) + ' ' + (C - len).toFixed(2)} strokeDashoffset={(-o).toFixed(2)} transform="rotate(-90 70 70)" {...tip(s[0] + ': ' + s[1] + ' (' + (s[1] / tot * 100).toFixed(0) + '%)')} />; })
              : <circle r={R} cx="70" cy="70" fill="none" stroke="var(--cc-n)" strokeWidth="20" opacity=".4" />}
            <text x="70" y="68" textAnchor="middle" className="cc-dn">{tot}</text><text x="70" y="84" textAnchor="middle" className="cc-dl">Total Orders</text>
          </svg>
        </a>
        <ul className="cc-leg">{seg.map((s) => <li key={s[0]}><i style={{ background: s[2] }} /><span>{s[0]}</span><b>{s[1]} ({tot ? Math.round(s[1] / tot * 100) : 0}%)</b></li>)}</ul>
      </div>
      <div className="cc-foot">Orders created in {ccMonthLabel(d.month)}. Each order is in exactly one group; they add up to the total.</div>
    </section>
  );
}

export function Quick({ can }) {
  const list = CC_QA.filter((q) => can(q[2]));
  return (
    <section className="cc-card cc-qa">
      <h2><Icon name="send" />Quick Actions</h2>
      {list.length
        ? <div className="cc-qs">{list.map((q) => <a key={q[0]} className="cc-q" href={q[3]}><span><Icon name={q[1]} /></span>{q[0]}</a>)}</div>
        : <div className="cc-foot">No entry forms are available to your account.</div>}
    </section>
  );
}
