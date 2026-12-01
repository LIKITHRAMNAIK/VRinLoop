const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
const originalEnv = {...process.env};
const types = ['due_today','due_tomorrow','overdue','weekly_upcoming','monthly_statement'];
const names = ['DueToday','DueTomorrow','Overdue','WeeklyUpcoming','MonthlyStatement'];
let state, calls, count=0;
function reset(){
 state={eligible:true, acquire:true, owned:true, lost:false, complete:true, fail:true, period:'current', result:{success:true,interrupted:false,processingErrors:0,cleanupErrors:0}};
 calls={acquire:0,run:0,stop:0,complete:0,fail:0,lease:0};
 process.env.NODE_ENV='production'; process.env.ENABLE_CRON='true';
}
const lock={getJobIdentity:(type)=>({id:type+':'+state.period,periodKey:state.period}),acquireJob:async()=>{calls.acquire++;if(state.acquireError)throw Error('mock');return state.acquire?{_id:'mock',lockToken:'mock',attempts:1}:null;},completeJob:async()=>{calls.complete++;if(state.completeError)throw Error('mock');return state.complete;},failJob:async()=>{calls.fail++;if(state.failError)throw Error('mock');return state.fail;}};
Module._load=function(request,parent,isMain){
 if(parent?.filename.endsWith('notificationCoordinator.js')){
  if(request==='../utils/notificationJobLock')return lock;
  if(request==='../utils/notificationSchedule')return {isJobEligible:()=>state.eligible};
  if(request==='../utils/notificationLease')return {startNotificationLease:()=>{calls.lease++;return {assertExecution:async()=>state.owned,getState:()=>({lost:state.lost}),stop:async()=>{calls.stop++;}};}};
  for(let i=0;i<names.length;i++)if(request===`../cron/${names[i][0].toLowerCase()+names[i].slice(1)}Cron`)return {[`run${names[i]}Cron`]:async(user,retry,options)=>{calls.run++;assert.equal(user,null);assert.equal(retry,false);assert.ok(options.runDate instanceof Date);assert.equal(await options.assertExecution(),true);if(state.runError)throw Error('mock');if(state.afterRun)state.afterRun();return {type:types[i],...state.result};}};
  throw Error('Unexpected coordinator dependency: '+request);
 }
 return originalLoad.apply(this,arguments);
};
let execute;
try{execute=require('./services/notificationCoordinator').executeNotificationJob;}finally{Module._load=originalLoad;}
const run=(type='due_today',source='internal_cron')=>execute(type,source);
async function test(name,fn){reset();await fn();console.log(`PASS ${++count}: ${name}`);}
(async()=>{
 await test('Invalid type rejected',async()=>{await assert.rejects(run('unknown'));assert.equal(calls.acquire,0);});
 await test('Invalid source rejected',async()=>{await assert.rejects(run('due_today','unknown'));assert.equal(calls.acquire,0);});
 await test('Test mode blocked',async()=>{process.env.NODE_ENV='test';assert.equal((await run()).status,'disabled');assert.equal(calls.acquire,0);});
 await test('Disabled cron blocked',async()=>{process.env.ENABLE_CRON='false';assert.equal((await run()).status,'disabled');assert.equal(calls.acquire,0);});
 await test('Early execution blocked',async()=>{state.eligible=false;assert.equal((await run()).status,'not_due');assert.equal(calls.acquire,0);});
 await test('Unavailable lock blocks execution',async()=>{state.acquire=false;assert.equal((await run()).status,'not_acquired');assert.equal(calls.run,0);assert.equal(calls.lease,0);});
 await test('Acquisition error fails closed',async()=>{state.acquireError=true;assert.equal((await run()).status,'execution_error');assert.equal(calls.run,0);});
 for(const type of types)await test(`${type} completes with correct runner`,async()=>{assert.equal((await run(type)).status,'completed');assert.equal(calls.run,1);assert.equal(calls.complete,1);assert.equal(calls.fail,0);assert.ok(calls.stop>=1);});
 await test('External scheduler accepted',async()=>assert.equal((await run('due_today','external_scheduler')).status,'completed'));
 await test('Startup accepted',async()=>assert.equal((await run('due_today','startup')).status,'completed'));
 await test('Initial ownership loss blocks runner',async()=>{state.owned=false;state.lost=true;assert.equal((await run()).status,'lock_lost');assert.equal(calls.run,0);assert.equal(calls.fail,0);assert.ok(calls.stop);});
 await test('Runner exception recorded',async()=>{state.runError=true;assert.equal((await run()).status,'failed');assert.equal(calls.complete,0);assert.equal(calls.fail,1);assert.ok(calls.stop);});
 await test('Incomplete scan rejected',async()=>{state.result.success=false;assert.equal((await run()).status,'failed');assert.equal(calls.complete,0);});
 await test('Wrong result type rejected',async()=>{state.result.type='overdue';assert.equal((await run()).status,'failed');});
 await test('Processing errors rejected',async()=>{state.result.processingErrors=1;assert.equal((await run()).status,'failed');});
 await test('PDF cleanup errors rejected',async()=>{state.result.cleanupErrors=1;assert.equal((await run('monthly_statement')).status,'failed');});
 await test('Interrupted result rejected',async()=>{state.result.interrupted=true;assert.equal((await run()).status,'failed');});
 await test('Ownership lost during scan',async()=>{state.afterRun=()=>{state.owned=false;state.lost=true;};assert.equal((await run()).status,'lock_lost');assert.equal(calls.complete,0);assert.equal(calls.fail,0);});
 await test('Period rollover prevents completion',async()=>{state.afterRun=()=>{state.period='next';};assert.equal((await run()).status,'failed');assert.equal(calls.complete,0);});
 await test('Completion rejection cannot report success',async()=>{state.complete=false;state.fail=false;assert.equal((await run()).status,'finalization_unconfirmed');});
 await test('Completion exception cannot report success',async()=>{state.completeError=true;state.fail=false;assert.equal((await run()).status,'finalization_unconfirmed');});
 await test('Failure update rejection reported',async()=>{state.runError=true;state.fail=false;assert.equal((await run()).status,'finalization_unconfirmed');});
 await test('Failure update exception reported',async()=>{state.runError=true;state.failError=true;assert.equal((await run()).status,'finalization_unconfirmed');assert.ok(calls.stop);});
 console.log(`ALL ${count} TESTS PASSED`);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{for(const k of ['NODE_ENV','ENABLE_CRON']){if(originalEnv[k]===undefined)delete process.env[k];else process.env[k]=originalEnv[k];}});
