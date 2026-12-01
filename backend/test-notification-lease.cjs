const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const lockPath = require.resolve('./utils/notificationJobLock');
const leasePath = require.resolve('./utils/notificationLease');
const originalSet = global.setTimeout, originalClear = global.clearTimeout;
const originalLock = require.cache[lockPath];
const timers = new Set();
let renew, owns, calls, passed = 0;
const job = { _id: 'due_today:test', lockToken: 'test-token', attempts: 1 };
function pass(name) { console.log(`PASS ${++passed}: ${name}`); }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; }
async function main() {
  global.setTimeout = (fn, ms) => { const t = {fn, ms, unref() { this.unreferenced = true; }}; timers.add(t); return t; };
  global.clearTimeout = t => timers.delete(t);
  require.cache[lockPath] = { id: lockPath, filename: lockPath, loaded: true, exports: {
    RENEW_INTERVAL_MS: 30000,
    renewJobLock: async j => { calls++; return renew(j); },
    ownsJobLock: async j => owns(j),
  }};
  const {startNotificationLease: start} = require(leasePath);
  let lease;
  async function reset() { if (lease) await lease.stop(); assert.equal(timers.size, 0); calls = 0; renew = async () => true; owns = async () => true; lease = start(job); }
  try {
    assert.throws(() => start({})); assert.throws(() => start({...job, attempts: 0})); pass('Invalid lease rejected');
    await reset(); assert.equal(timers.size, 1); assert.equal([...timers][0].ms, 30000); pass('Initial renewal scheduled at 30 seconds');
    assert.equal([...timers][0].unreferenced, true); pass('Timer does not keep process alive');
    const t = [...timers][0]; timers.delete(t); t.fn(); await flush(); assert.equal(calls, 1); assert.equal(timers.size, 1); pass('Automatic renewal reschedules');
    assert.equal(await lease.assertExecution(), true); pass('Valid ownership accepted');
    assert.equal(await lease.renewNow(), true); assert.equal(calls, 2); assert.equal(timers.size, 1); pass('Manual renewal replaces timer');
    await reset(); const pending = deferred(); renew = () => pending.promise; const a = lease.renewNow(), b = lease.renewNow(); await flush(); assert.equal(calls, 1); assert.equal(timers.size, 0); assert.equal(lease.getState().renewing, true); pending.resolve(true); assert.deepEqual(await Promise.all([a,b]), [true,true]); pass('Concurrent renewals share one operation');
    await reset(); renew = async () => false; assert.equal(await lease.renewNow(), false); assert.equal(lease.getState().lost, true); assert.equal(timers.size, 0); pass('Rejected renewal loses lock');
    assert.equal(await lease.renewNow(), false); assert.equal(await lease.assertExecution(), false); assert.equal(calls, 1); pass('Lost lease cannot restart');
    await reset(); renew = async () => {throw Error('simulated');}; assert.equal(await lease.renewNow(), false); assert.equal(lease.getState().lost, true); assert.equal(timers.size, 0); pass('Renewal exception fails closed');
    await reset(); owns = async () => false; assert.equal(await lease.assertExecution(), false); assert.equal(lease.getState().lost, true); assert.equal(timers.size, 0); pass('Ownership rejection fails closed');
    await reset(); owns = async () => {throw Error('simulated');}; assert.equal(await lease.assertExecution(), false); assert.equal(lease.getState().lost, true); pass('Ownership exception fails closed');
    await reset(); await lease.stop(); assert.equal(timers.size, 0); assert.equal(lease.getState().stopped, true); assert.equal(await lease.renewNow(), false); assert.equal(await lease.assertExecution(), false); pass('Stop clears timer and prevents restart');
    await reset(); const p = deferred(); renew = () => p.promise; const r = lease.renewNow(); await flush(); let done = false; const s = lease.stop().then(() => {done = true;}); await flush(); assert.equal(done, false); p.resolve(true); assert.equal(await r, false); await s; assert.equal(timers.size, 0); pass('Stop waits for active renewal');
    await reset(); const q = deferred(); owns = () => q.promise; const check = lease.assertExecution(); await lease.stop(); q.resolve(true); assert.equal(await check, false); pass('Ownership result rejected after stop');
    await reset(); const z = deferred(); owns = () => z.promise; const checking = lease.assertExecution(); renew = async () => false; await lease.renewNow(); z.resolve(true); assert.equal(await checking, false); pass('Ownership result rejected after lock loss');
    await reset(); await lease.stop(); const mutable = {...job}; lease = start(mutable); mutable.lockToken = 'changed'; mutable.attempts = 99; renew = async j => {assert.deepEqual(j, job); assert.ok(Object.isFrozen(j)); return true;}; assert.equal(await lease.renewNow(), true); pass('Original lock identity remains immutable');
    await lease.stop(); await lease.stop(); assert.equal(timers.size, 0); pass('Repeated stop is safe');
    console.log(`ALL ${passed} TESTS PASSED`);
  } finally { if (lease) await lease.stop(); }
}
main().catch(e => {console.error(e); process.exitCode = 1;}).finally(() => {global.setTimeout = originalSet; global.clearTimeout = originalClear; delete require.cache[leasePath]; if(originalLock) require.cache[lockPath] = originalLock; else delete require.cache[lockPath];});
