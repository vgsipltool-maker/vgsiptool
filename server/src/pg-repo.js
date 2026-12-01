'use strict';
/* Postgres implementation of the repository the rules already use (what backend/SheetsRepo.gs provided for Google Sheets).
   Same interface and the same value rules, so the rules run unchanged:
     - every read returns plain objects with the columns of VGS.SCHEMA[name], in the order the rows were written (row_seq);
     - columns in VGS.NUMERIC_COLS come back as numbers (blank = 0), every other column as text (blank = '');
     - dates come back as 'YYYY-MM-DD', times as 'YYYY-MM-DDTHH:MM:SS+05:30' (IST), exactly the shapes the sheets held;
     - a whole table is read once per request and cached; every write keeps the cache exact (it re-reads what Postgres stored via RETURNING).
   Transactions: while ctx.lock.run is active the queries go through the locked transaction; the rules never write outside the lock. */

const IST = "to_char(%c at time zone 'Asia/Kolkata', 'YYYY-MM-DD\"T\"HH24:MI:SS') || '+05:30'";
const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"';

/** meta: { table: { column: pgType } } read from information_schema. io: { read(sql, params), write(sql, params), inLock(), enforceLock }. */
function makePgRepo(VGS, meta, io) {
  const NUM = VGS.NUMERIC_COLS, SCHEMA = VGS.SCHEMA;
  const tables = {}, cache = {};
  const hooks = { before: null, after: null };
  /* Shared memory across requests (io.shared), validated by table_versions: a database trigger bumps a table's version on every change, so a table is re-read
     only when its version moved. One cheap query per request replaces one query per table. Rules that keep this exact:
       - versions are read BEFORE the rows, so a remembered label is never newer than its data (a stale label only causes a harmless re-read);
       - after taking the write lock the versions are read again (inside the lock nothing else can write);
       - a table this request has WRITTEN is never remembered (its rows may be uncommitted and a rollback would leave rows that never existed). */
  const useVersions = !!(io.shared && meta.table_versions);
  let versions = null; const written = {};
  function currentVersions() {
    if (!versions) { versions = {}; io.read('select "name", v from table_versions', []).forEach((r) => { versions[r.name] = String(r.v); }); }
    return versions;
  }

  function table(name) {
    if (tables[name]) return tables[name];
    const cols = SCHEMA[name], types = meta[name.toLowerCase()];
    if (!cols || !types) throw VGS.Err('SETUP', 'Table "' + name + '" is missing in the database. Run the migration (supabase/migrations).');
    cols.forEach((c) => { if (!types[c]) throw VGS.Err('SETUP', 'Table "' + name + '" has no column "' + c + '". Run the migration.'); });
    const sel = cols.map((c) => {
      const t = types[c];
      if (t === 'date') return `to_char(${qi(c)}, 'YYYY-MM-DD') as ${qi(c)}`;
      if (t === 'timestamp with time zone') return IST.replace('%c', qi(c)) + ' as ' + qi(c);
      return qi(c);
    }).join(', ') + ', row_seq';
    return (tables[name] = { name, pg: qi(name.toLowerCase()), cols, types, sel, qcols: cols.map(qi) });
  }

  function unpack(t, row) {
    const o = { _row: Number(row.row_seq) };
    t.cols.forEach((c) => {
      const v = row[c];
      if (NUM[c]) o[c] = (v === null || v === undefined || v === '') ? 0 : Number(v);
      else o[c] = (v === null || v === undefined) ? '' : String(v);
    });
    return o;
  }
  /** Value to store. Blank becomes NULL (read back as '' or 0 exactly like a blank sheet cell). */
  function pack(t, obj, c) {
    let v = obj[c];
    if (v === undefined || v === null || v === '') return null;
    if (NUM[c]) { const n = Number(v); if (!isFinite(n)) throw VGS.Err('INTERNAL', 'Column ' + t.name + '.' + c + ' expects a number, got ' + JSON.stringify(v)); return n; }
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return String(v);
  }
  const strip = (o) => { const c = Object.assign({}, o); delete c._row; return c; };

  function readAllRaw(name) { const t = table(name); return io.read(`select ${t.sel} from ${t.pg} order by row_seq`, []).map((r) => unpack(t, r)); }
  function readAll(name) {
    if (cache[name]) return cache[name];
    if (!useVersions || written[name]) return (cache[name] = readAllRaw(name));   // a table this request wrote is read from the database, never from shared memory (read-your-writes)
    const label = currentVersions()[name.toLowerCase()], hit = io.shared.rows[name];
    if (hit && label !== undefined && hit.v === label) return (cache[name] = hit.rows.slice());   // unchanged since it was remembered
    const rows = readAllRaw(name);
    if (label !== undefined && !written[name]) io.shared.rows[name] = { v: label, rows: rows.slice() };
    return (cache[name] = rows);
  }
  function readLast(name) {
    if (cache[name]) { const c = cache[name]; return c.length ? c[c.length - 1] : null; }
    const t = table(name), r = io.read(`select ${t.sel} from ${t.pg} order by row_seq desc limit 1`, []);
    return r.length ? unpack(t, r[0]) : null;
  }
  function guard(name, op) { if (io.enforceLock && !io.inLock()) throw new Error('Write outside the lock: ' + name + ' ' + op); }
  function verify(name) {
    if (!VGS.DEBUG_CACHE_VERIFY || !cache[name]) return;
    const fresh = JSON.stringify(readAllRaw(name)), mine = JSON.stringify(cache[name]);
    if (fresh !== mine) throw new Error('READ CACHE DIVERGED from table ' + name + '\nfresh: ' + fresh.slice(0, 400) + '\ncache: ' + mine.slice(0, 400));
  }
  function pre(name, op) { if (hooks.before) hooks.before(name, op); }
  function post(name, op, n) { if (hooks.after) hooks.after(name, op, n); }

  function appendRows(name, objs) {
    if (!objs.length) return; guard(name, 'insert'); pre(name, 'insert'); written[name] = true;
    const t = table(name), per = Math.max(1, Math.floor(30000 / t.cols.length)); let done = 0;
    try {
      for (let i = 0; i < objs.length; i += per) {
        const chunk = objs.slice(i, i + per), params = [];
        const values = chunk.map((o) => '(' + t.cols.map((c) => { params.push(pack(t, o, c)); return '$' + params.length; }).join(', ') + ')').join(', ');
        const rows = io.write(`insert into ${t.pg} (${t.qcols.join(', ')}) values ${values} returning ${t.sel}`, params);
        if (cache[name]) rows.forEach((r) => cache[name].push(unpack(t, r)));
        done += rows.length;
      }
    } catch (e) { delete cache[name]; throw e; }
    verify(name); post(name, 'insert', done);
  }
  function writeRow(name, rowSeq, obj) {
    guard(name, 'update'); pre(name, 'update'); written[name] = true;
    const t = table(name), params = [];
    const set = t.cols.map((c) => { params.push(pack(t, obj, c)); return qi(c) + ' = $' + params.length; }).join(', ');
    params.push(rowSeq);
    try {
      const rows = io.write(`update ${t.pg} set ${set} where row_seq = $${params.length} returning ${t.sel}`, params);
      if (cache[name] && rows.length) { const fresh = unpack(t, rows[0]); for (let i = 0; i < cache[name].length; i++) if (cache[name][i]._row === rowSeq) { cache[name][i] = fresh; break; } }
    } catch (e) { delete cache[name]; throw e; }
    verify(name); post(name, 'update', 1);
  }
  function upsert(name, keyCol, obj) {
    const hit = readAll(name).filter((r) => r[keyCol] === obj[keyCol])[0];
    if (hit) writeRow(name, hit._row, obj); else appendRows(name, [obj]);
  }
  function deleteRows(name, rowSeqs) {
    if (!rowSeqs.length) return; guard(name, 'delete'); pre(name, 'delete'); written[name] = true;
    const t = table(name);
    try { for (let i = 0; i < rowSeqs.length; i += 1000) io.write(`delete from ${t.pg} where row_seq in (${rowSeqs.slice(i, i + 1000).map(Number).join(',')})`, []); }
    catch (e) { delete cache[name]; throw e; }
    if (cache[name]) { const gone = {}; rowSeqs.forEach((r) => { gone[r] = 1; }); cache[name] = cache[name].filter((o) => !gone[o._row]); }
    verify(name); post(name, 'delete', rowSeqs.length);
  }

  const repo = {};
  repo.hooks = hooks;
  repo.dbOf = () => '';
  repo.raw = () => { throw new Error('repo.raw is Google Sheets only'); };
  repo.t = function (name) {
    return {
      all: () => readAll(name).map(strip),
      insert: (rows) => appendRows(name, rows),
      save: (keyCol, obj) => upsert(name, keyCol, obj),
      saveMany: (keyCol, objs) => {
        if (!objs.length) return;
        const have = {}; readAll(name).forEach((r) => { have[r[keyCol]] = r._row; });
        const fresh = []; objs.forEach((o) => { if (have[o[keyCol]]) writeRow(name, have[o[keyCol]], o); else fresh.push(o); });
        appendRows(name, fresh);
      },
      purge: (fn) => { const rows = readAll(name).filter((r) => fn(strip(r))).map((r) => r._row); deleteRows(name, rows); return rows.length; },
      last: () => { const o = readLast(name); return o ? strip(o) : null; }
    };
  };
  repo.invalidate = () => { Object.keys(cache).forEach((k) => delete cache[k]); versions = null; Object.keys(written).forEach((k) => delete written[k]); };
  /* The schema is managed by migrations (supabase/migrations), not by the app: nothing to add at run time. */
  repo.schemaGaps = () => [];
  repo.addMissing = () => [];
  repo.users = {
    all: () => readAll('Users').map(strip),
    byId: (id) => repo.users.all().filter((u) => u.user_id === id)[0] || null,
    byEmail: (e) => repo.users.all().filter((u) => u.email.toLowerCase() === e)[0] || null,
    save: (u) => upsert('Users', 'user_id', u)
  };
  repo.counters = {
    /** Returns the next number for `key`; never lower than `floor + 1`, so a damaged counter self-heals. */
    next: (key, floor) => {
      const row = readAll('Counters').filter((c) => c.key === key)[0];
      const v = Math.max(row ? row.value : 0, floor || 0) + 1;
      const rec = { key, value: v, updated_at: new Date().toISOString() };
      if (row) writeRow('Counters', row._row, rec); else appendRows('Counters', [rec]);
      return v;
    }
  };
  return repo;
}

/** SELECT list for a table: dates as 'YYYY-MM-DD', times as IST ISO text, everything else as stored, plus row_seq. Used by the repo and by the Google Sheets mirror. */
function selectList(VGS, meta, name) {
  const cols = VGS.SCHEMA[name], types = meta[name.toLowerCase()];
  const sel = cols.map((c) => { const t = types[c]; if (t === 'date') return `to_char(${qi(c)}, 'YYYY-MM-DD') as ${qi(c)}`; if (t === 'timestamp with time zone') return IST.replace('%c', qi(c)) + ' as ' + qi(c); return qi(c); }).join(', ') + ', row_seq';
  return { cols, sel, pg: qi(name.toLowerCase()) };
}

/** Reads { table: { column: type } } for the public schema (one query). */
function readMeta(db) {
  const rows = db.q("select table_name t, column_name c, data_type d from information_schema.columns where table_schema = 'public'", []);
  const m = {}; rows.forEach((r) => { (m[r.t] = m[r.t] || {})[r.c] = r.d; }); return m;
}

module.exports = { makePgRepo, readMeta, selectList };
