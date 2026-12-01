import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { ccMonthLabel, fmtTs } from '../lib/format.js';
import { useToast } from '../components/Toasts.jsx';
import { useSession } from '../state/session.jsx';
import { ccExcel, ccPdf } from './cc/exports.js';
import { Attention, Donut, Flow, Kpis, Parties, Quick, Trend } from './cc/parts.jsx';

/* Home › Command Centre: the monthly management overview. Read-only; every figure comes from the backend action home.month (HomeMonth.gs).
   Spec: COMMAND_CENTRE.md. Behaviour follows src/js/47-home.js. */

const HEAD = (
  <div><h1>Command Centre</h1><div className="sub">Monthly factory performance, key metrics and action items at a glance.</div></div>
);

export function CommandCentre() {
  const { api, can } = useSession();
  const toast = useToast();
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [series, setSeries] = useState('resin_cbm');
  const [rankO, setRankO] = useState('by_amount');
  const [rankD, setRankD] = useState('by_amount');
  const [tipState, setTip] = useState(null);
  const seq = useRef(0);

  const load = useCallback(async (m) => {
    const mine = ++seq.current; setBusy(true); setError('');
    try {
      const d = await api('home.month', m ? { month: m } : {});
      if (mine !== seq.current) return;   // a newer request superseded this one
      setData(d); setMonth(d.month);
    } catch (e) { if (mine === seq.current) setError(e.message || 'The Command Centre could not be loaded.'); }
    finally { if (mine === seq.current) setBusy(false); }
  }, [api]);

  useEffect(() => { load(''); }, [load]);

  if (!can('home.month') && !can('home.get')) {
    return <><div className="page-head"><div><h1>Command Centre</h1></div></div><div className="banner warn">Your account cannot open the Command Centre.</div></>;
  }

  const tip = (text) => ({
    'data-tip': text,
    onMouseEnter: (e) => setTip({ text, x: e.clientX, y: e.clientY }),
    onMouseMove: (e) => setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : t)),
    onMouseLeave: () => setTip(null)
  });

  if (!data) {
    return (
      <div className="cc"><div className="cc-head">{HEAD}</div>
        {error
          ? <div className="banner crit" role="alert">{error} <button className="btn sm" id="cc-retry" onClick={() => load('')}>Try again</button></div>
          : <div className="loading">Loading…</div>}
      </div>
    );
  }

  const d = data, errKeys = Object.keys(d.errors || {});
  return (
    <div className={'cc' + (busy ? ' cc-busy' : '')}>
      {tipState ? <div className="cc-tip" id="cc-tip" style={{ left: Math.max(4, Math.min(window.innerWidth - 190, tipState.x + 12)), top: Math.max(4, tipState.y - 36) }}>{tipState.text}</div> : null}
      <div className="cc-head">
        {HEAD}
        <div className="cc-tools">
          <label className="cc-m"><span className="sr-only">Month and year</span><Icon name="cal" />
            <input type="month" id="cc-mo" max={d.today.slice(0, 7)} value={month} aria-label="Month and year" onChange={(e) => { if (e.target.value) { setMonth(e.target.value); load(e.target.value); } }} />
          </label>
          <button className="btn" id="cc-rf" onClick={() => load(month)}><Icon name="undo" />Refresh</button>
          <button className="btn" id="cc-xl" onClick={() => ccExcel(d)}><Icon name="inbox" />Export Excel</button>
          <button className="btn" id="cc-pd" onClick={() => ccPdf(d, () => toast('Printing is not available in this window.', 'err'))}><Icon name="list" />Download PDF</button>
        </div>
      </div>
      {error ? <div className="banner crit" role="alert">{error}</div> : null}
      <div className="cc-meta">
        Showing {ccMonthLabel(d.month)}{d.is_current ? ' (month in progress)' : ''} · Last refreshed {fmtTs(d.generated_at)} · <b>As of Now</b>: Pending Orders, Pending Amount and Attention Required use today's balances, not the month.
        {errKeys.length ? <> <span className="cc-err">Some sections could not load: {errKeys.join(', ')}.</span></> : null}
      </div>
      <Kpis d={d} />
      <div className="cc-g2"><Flow d={d} /><Trend d={d} series={series} onSeries={setSeries} tip={tip} /></div>
      <div className="cc-g3">
        <div className="cc-pp"><Parties d={d} kind="order" rank={rankO} onRank={setRankO} /><Parties d={d} kind="dispatch" rank={rankD} onRank={setRankD} /></div>
        <Attention d={d} />
        <div className="cc-bb"><Donut d={d} tip={tip} /><Quick can={can} /></div>
      </div>
    </div>
  );
}
