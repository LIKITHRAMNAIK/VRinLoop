const assert = require('node:assert/strict');
const Module = require('node:module');
const RealDate = Date;
process.env.NODE_ENV = 'test';
process.env.ENABLE_CRON = 'false';
process.env.ENABLE_TEST_EMAIL = 'false';
global.fetch = async () => { throw new Error('Network blocked'); };
const types = ['due_today','due_tomorrow','overdue','weekly_upcoming','monthly_statement'];
const files = ['dueTodayCron','dueTomorrowCron','overdueCron','weeklyUpcomingCron','monthlyStatementCron'];
const names = ['runDueTodayCron','runDueTomorrowCron','runOverdueCron','runWeeklyUpcomingCron','runMonthlyStatementCron'];
const user = '000000000000000000000001';
let clock, updates, queries, calls, eligible, outcomes, updateHook, existsHook;
function reset(at = '2026-12-01T04:00:00Z') {
  clock = RealDate.parse(at); updates = []; queries = []; calls = [];
  eligible = new Set(); outcomes = {}; updateHook = null; existsHook = null;
}
class FakeDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}
const log = {
  async updateMany(filter, change) {
    assert.equal(filter.user, user); updates.push({filter, change});
    return updateHook ? updateHook(filter, change) : {modifiedCount: 0};
  },
  async exists(filter) {
    assert.equal(filter.user, user); queries.push(filter);
    return existsHook ? existsHook(filter) : eligible.has(filter.type);
  }
};
const mocks = Object.fromEntries(files.map((file,i) => ['./'+file, {
  [names[i]]: async (id, retryOnly, options) => {
    assert.equal(id,user); assert.equal(retryOnly,true);
    calls.push({type:types[i],options});
    if (outcomes[types[i]]) return outcomes[types[i]](options);
    assert.equal(await options.assertExecution(),true);
    return {type:types[i],success:true,sent:1};
  }
}]));
const originalLoad = Module._load;
let run;
try {
  Module._load = function(request,parent,isMain) {
    if (parent?.filename.endsWith('emailRetryCron.js')) {
      if (request === '../models/EmailLog') return log;
      if (Object.hasOwn(mocks,request)) return mocks[request];
      if (request !== '../utils/notificationDates') throw new Error('Unexpected dependency: '+request);
    }
    return originalLoad.apply(this,arguments);
  };
  ({runEmailRetryCron:run} = require('./cron/emailRetryCron'));
} finally { Module._load = originalLoad; }
let passed = 0;
function pass(name) { console.log(`PASS ${++passed}: ${name}`); }
async function main() {
  global.Date = FakeDate;
  reset();
  updateHook = f => ({modifiedCount: f.status === 'processing' ? 1 : ['due_today','weekly_upcoming','monthly_statement'].includes(f.type) ? 1 : 0});
  let r = await run(user);
  assert.equal(r.success,true); assert.equal(r.recovered,1); assert.equal(r.expired,3); assert.equal(r.jobsChecked,5); assert.equal(r.jobsSkipped,5);
  pass('Structured recovery summary accuracy');
  reset(); r = await run(user);
  assert.equal(r.success,true); assert.equal(r.jobsExecuted,0); assert.equal(r.jobsSkipped,5); assert.equal(r.sent,0); assert.equal(calls.length,0);
  pass('Empty retry scan summary');
  reset(); eligible.add('due_today'); r = await run(user);
  assert.equal(r.success,true); assert.equal(r.jobsExecuted,1); assert.equal(r.sent,1); assert.equal(r.jobsSkipped,4);
  pass('Eligible retry execution summary');
  reset(); eligible.add('due_today'); outcomes.due_today = () => ({type:'due_today',success:false,processingErrors:1}); r = await run(user);
  assert.equal(r.success,false); assert.equal(r.jobsFailed,1); assert.equal(r.processingErrors,1);
  pass('Underlying cron failure detected');
  reset(); eligible.add('due_today'); outcomes.due_today = () => ({type:'due_today',success:false,interrupted:true}); r = await run(user);
  assert.equal(r.success,false); assert.equal(r.jobsInterrupted,1); assert.equal(r.jobsFailed,1);
  pass('Underlying cron interruption detected');
  reset(); eligible.add('due_today'); outcomes.due_today = () => ({type:'overdue',success:true}); r = await run(user);
  assert.equal(r.success,false); assert.equal(r.jobsFailed,1); assert.equal(r.processingErrors,1);
  pass('Invalid cron execution result rejected');
  reset(); updateHook = () => { throw new Error('Mock database failure'); }; r = await run(user);
  assert.equal(r.success,false); assert.equal(r.processingErrors,1); assert.equal(r.jobsChecked,0); assert.equal(calls.length,0);
  pass('Reservation recovery database failure handled');
  reset(); eligible.add('due_today'); eligible.add('overdue'); outcomes.due_today = () => { throw new Error('Mock job failure'); }; r = await run(user);
  assert.equal(r.success,false); assert.equal(r.jobsFailed,1); assert.equal(r.jobsExecuted,2); assert.equal(r.sent,1); assert.deepEqual(calls.map(c=>c.type),['due_today','overdue']);
  pass('Individual job failure does not block remaining jobs');
  reset(); eligible.add('monthly_statement'); outcomes.monthly_statement = () => ({type:'monthly_statement',success:false,sent:1,cleanupErrors:1}); r = await run(user);
  assert.equal(r.success,false); assert.equal(r.sent,1); assert.equal(r.cleanupErrors,1);
  pass('PDF cleanup errors correctly reported');
  reset(); types.forEach(t=>eligible.add(t)); const initial = clock; existsHook = () => { clock += 1000; return true; }; r = await run(user);
  assert.equal(r.success,true); assert.equal(calls.length,5); assert.ok(calls.every(c=>c.options.runDate.getTime()===initial));
  pass('Consistent execution date passed to cron jobs');
  for (const [label,at,type] of [['daily','2026-12-01T18:29:59Z','due_today'],['weekly','2026-12-06T18:29:59Z','weekly_upcoming'],['monthly','2026-12-31T18:29:59Z','monthly_statement']]) {
    reset(at); existsHook = f => { if(f.type===type) { clock+=2000; return true; } return false; };
    r = await run(user); assert.equal(r.success,false); assert.ok(r.jobsInterrupted>0); assert.equal(calls.length,0); assert.ok(queries.some(q=>q.type===type));
    // Also verify the callback rejects a boundary crossed inside a runner.
    reset(at); eligible.add(type); outcomes[type] = async options => { assert.equal(await options.assertExecution(),true); clock+=2000; assert.equal(await options.assertExecution(),false); return {type,success:false,interrupted:true}; };
    r = await run(user); assert.equal(r.success,false); assert.ok(r.jobsInterrupted>0); assert.equal(calls.length,1);
    pass(`IST ${label} period rollover protection`);
  }
  console.log(`ALL ${passed} TESTS PASSED`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{global.Date=RealDate;});
