'use strict';
/* DB helper thread. Owns the database connection and answers the rules thread's requests one at a time (db-sync.js is the other end).
   A request is { id, op, args }; the answer is { id, result } or { id, error }, then the shared flag is raised so the waiting thread wakes up. */
const { workerData } = require('worker_threads');
const { makeDriver } = require('./drivers');

const port = workerData.port, flag = new Int32Array(workerData.sab);
let driver = null;

async function run(op, a) {
  switch (op) {
    case 'init': driver = await makeDriver(workerData.driver); return true;
    case 'q': return driver.q(a[0], a[1]);
    case 'tq': return driver.tq(a[0], a[1]);
    case 'begin': return driver.begin(a[0]);
    case 'commit': return driver.commit();
    case 'rollback': return driver.rollback();
    case 'exec': return driver.exec(a[0]);
    case 'kvGet': return driver.kvGet(a[0]);
    case 'kvPut': return driver.kvPut(a[0], a[1], a[2]);
    case 'kvDel': return driver.kvDel(a[0]);
    case 'kvKeys': return driver.kvKeys(a[0]);                           // every live key that starts with a prefix, in ONE round trip
    case 'mail': return driver.mailer.send(a[0]);
    case 'mailMode': driver.mailer.fail = !!a[0]; return true;          // tests only (sink mailer)
    case 'mailSent': return driver.mailer.sent || [];                    // tests only
    case 'close': { if (driver) await driver.close(); return true; }
    default: throw new Error('unknown db op ' + op);
  }
}

port.on('message', async (m) => {
  let reply;
  try { reply = { id: m.id, result: await run(m.op, m.args || []) }; }
  catch (e) { reply = { id: m.id, error: { message: String(e && e.message || e), code: e && e.code, vgsCode: e && e.vgsCode, detail: e && e.detail, constraint: e && e.constraint, table: e && e.table } }; }
  port.postMessage(reply);
  Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});
