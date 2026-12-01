const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const path = require('path');
async function main() {
  const config = require('dotenv').config({path:path.join(__dirname,'.env.test'),override:true});
  assert.ok(!config.error && config.parsed?.MONGO_URI);
  process.env.NODE_ENV='test'; process.env.ENABLE_CRON='false'; process.env.ENABLE_TEST_EMAIL='false';
  global.fetch=async()=>{throw new Error('HTTP blocked');};
  const uri=new URL(process.env.MONGO_URI);
  assert.equal(uri.protocol,'mongodb+srv:'); assert.equal(uri.username,'vrinloop_test_user'); assert.equal(uri.pathname,'/vrinloop_test');
  await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});
  assert.equal(mongoose.connection.name,'vrinloop_test');
  const Job=require('./models/NotificationJob');
  const L=require('./utils/notificationJobLock');
  const now=new Date();
  const types=['due_today','due_tomorrow','overdue','weekly_upcoming','monthly_statement'];
  const ids=types.map(t=>L.getJobIdentity(t,now).id);
  assert.equal(await Job.countDocuments({}),0,'Test collection must be empty; no existing records will be removed');
  let passed=0;
  const pass=s=>console.log(`PASS ${++passed}: ${s}`);
  const acquire=(t,s='internal_cron')=>L.acquireJob(t,s,now);
  const expire=async j=>{const r=await Job.updateOne({_id:j._id,lockToken:j.lockToken, status:'running'},{$set:{leaseUntil:new Date(Date.now()-1000)}});assert.equal(r.modifiedCount,1);};
  try {
    const a=await acquire('due_today'); assert.ok(a); assert.equal(a.attempts,1); pass('Initial job lock acquisition');
    const contenders=await Promise.all(Array.from({length:12},(_,i)=>acquire('due_tomorrow',['internal_cron','external_scheduler','startup'][i%3])));
    assert.equal(contenders.filter(Boolean).length,1); const b=contenders.find(Boolean); pass('Concurrent lock acquisition');
    assert.equal(await acquire('due_today','external_scheduler'),null); pass('Duplicate scheduler request blocked');
    const c=await acquire('overdue'); assert.ok(c); assert.notEqual(c._id,a._id); pass('Different job types remain independent');
    const boundary=new Date('2026-12-01T18:30:00Z');
    assert.equal(L.getJobIdentity('due_today',boundary).id,'due_today:2026-12-02'); pass('Correct IST daily job identity');
    assert.equal(L.getJobIdentity('weekly_upcoming',new Date('2026-12-06T18:30:00Z')).id,'weekly_upcoming:2026-12-07'); pass('Correct IST weekly job identity');
    assert.equal(L.getJobIdentity('monthly_statement',new Date('2026-12-31T18:30:00Z')).id,'monthly_statement:2027-01'); pass('Correct IST monthly job identity');
    assert.equal(await L.ownsJobLock(a),true); pass('Valid lock ownership verification');
    const forged={_id:a._id,attempts:a.attempts,lockToken:'invalid-token'};
    assert.equal(await L.ownsJobLock(forged),false); pass('Invalid lock token rejected');
    await Job.updateOne({_id:a._id,lockToken:a.lockToken},{$set:{leaseUntil:new Date(Date.now()+60000)}});
    const before=await Job.findById(a._id); assert.equal(await L.renewJobLock(a),true); const after=await Job.findById(a._id); assert.ok(after.leaseUntil>before.leaseUntil); pass('Active lease renewal');
    await expire(a); assert.equal(await L.ownsJobLock(a),false);
    const recovered=await acquire('due_today','startup'); assert.ok(recovered); assert.equal(recovered.attempts,2); assert.notEqual(recovered.lockToken,a.lockToken); pass('Expired lease recovery');
    assert.equal(await L.ownsJobLock(a),false); assert.equal(await L.renewJobLock(a),false); pass('Previous lock owner rejected');
    assert.equal(await L.completeJob(a),false); assert.equal(await L.completeJob(forged),false); pass('Unauthorized completion blocked');
    assert.equal(await L.failJob(a),false); assert.equal(await L.failJob(forged),false); assert.equal(await L.ownsJobLock(recovered),true); pass('Unauthorized failure update blocked');
    assert.equal(await L.completeJob(recovered),true); const completed=await Job.findById(a._id); assert.equal(completed.status,'completed'); assert.equal(completed.lockToken,null); assert.ok(completed.completedAt); pass('Successful job completion');
    assert.equal(await acquire('due_today'),null); pass('Completed job cannot execute again');
    assert.equal(await L.failJob(b),true); assert.equal(await acquire('due_tomorrow'),null); pass('Failed job retry waiting period');
    const ageFailure=async j=>{const r=await Job.updateOne({_id:j._id,status:'failed',attempts:j.attempts},{$set:{updatedAt:new Date(Date.now()-L.RETRY_DELAY_MS-1000)}},{timestamps:false});assert.equal(r.modifiedCount,1);};
    await ageFailure(b); const second=await acquire('due_tomorrow','startup'); assert.ok(second); assert.equal(second.attempts,2); pass('Failed job recovery');
    assert.equal(await L.failJob(second),true); await ageFailure(second); const third=await acquire('due_tomorrow'); assert.ok(third); assert.equal(third.attempts,L.MAX_JOB_ATTEMPTS); await expire(third); assert.equal(await acquire('due_tomorrow'),null); pass('Maximum job attempts enforced');
    const yesterday=new Date(now.getTime()-86400000); assert.equal(await L.acquireJob('overdue','startup',yesterday),null); pass('Expired IST period acquisition blocked');
    console.log(`ALL ${passed} TESTS PASSED`);
  } finally {
    const result=await Job.deleteMany({_id:{$in:ids}}); console.log('Temporary job records removed:',result.deletedCount);
  }
}
main().catch(e=>{console.error('TEST FAILED:',e.name,e.message);process.exitCode=1;}).finally(()=>mongoose.disconnect());
