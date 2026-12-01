'use strict';
/* Synchronous bridge to the database.
   The business rules (backend/*.gs) are SYNCHRONOUS code written for Apps Script: ctx.repo.t('X').all() must return rows, not a promise. Database
   drivers are asynchronous. So the driver lives in a helper thread, and this class sends it one request at a time and BLOCKS the calling thread
   (Atomics.wait) until the answer is back. The rules run unchanged, with real SQL and real transactions behind them. */
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
const path = require('path');

class DbError extends Error { constructor(e) { super(e.message); this.code = e.code; this.vgsCode = e.vgsCode; this.detail = e.detail; this.constraint = e.constraint; this.table = e.table; } }

class SyncDb {
  /** driverCfg: { kind: 'pg', url } | { kind: 'pglite', schemaSql, dataDir } plus optional mail: { smtpUrl, from, sink } */
  constructor(driverCfg, opts) {
    opts = opts || {}; this.timeoutMs = opts.timeoutMs || 60000; this.n = 0; this.calls = 0;   // calls = round trips to the database (init excluded)
    this.sab = new SharedArrayBuffer(4); this.flag = new Int32Array(this.sab);
    const ch = new MessageChannel(); this.port = ch.port1;
    this.worker = new Worker(path.join(__dirname, 'db-worker.js'), { workerData: { port: ch.port2, sab: this.sab, driver: driverCfg }, transferList: [ch.port2] });
    this.worker.on('error', (e) => { this.dead = e; });
    this.worker.unref(); this.port.unref();   // the helper must never keep the process alive: callers close() it, and an abandoned one dies with the process
    this.call('init');
  }
  /** Runs one operation in the helper thread and waits for its answer. Throws DbError (with .code / .vgsCode) if the database refused. */
  call(op, args) {
    if (this.dead) throw this.dead;
    Atomics.store(this.flag, 0, 0);
    if (op !== 'init') this.calls++;
    const id = ++this.n; this.port.postMessage({ id, op, args });
    const r = Atomics.wait(this.flag, 0, 0, op === 'init' ? 120000 : this.timeoutMs);
    if (r === 'timed-out') throw new Error('The database did not answer in time (' + op + ').');
    const got = receiveMessageOnPort(this.port);
    if (!got) throw new Error('The database helper returned no answer (' + op + ').');
    const m = got.message;
    if (m.error) throw new DbError(m.error);
    return m.result;
  }
  q(sql, params) { return this.call('q', [sql, params]); }
  close() { try { this.call('close'); } catch (e) { /* closing */ } return this.worker.terminate(); }
}

module.exports = { SyncDb, DbError };
