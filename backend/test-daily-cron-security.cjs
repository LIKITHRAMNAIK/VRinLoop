const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('crypto');
const path = require('path');

async function main() {
  const config = require('dotenv').config({path:path.join(__dirname,'.env.test'),override:true});
  assert.ok(!config.error && config.parsed?.MONGO_URI);
  Object.assign(process.env,{NODE_ENV:'test',ENABLE_CRON:'false',ENABLE_TEST_EMAIL:'false'});
  delete process.env.TEST_EMAIL_RECIPIENT;
  const uri = new URL(process.env.MONGO_URI);
  assert.equal(uri.protocol,'mongodb+srv:');
  assert.equal(uri.username,'vrinloop_test_user');
  assert.equal(uri.pathname,'/vrinloop_test');
  await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});
  assert.equal(mongoose.connection.name,'vrinloop_test');
  const User=require('./models/User');
  const Transaction=require('./models/Transaction');
  const EmailLog=require('./models/EmailLog');
  const {getDueDateRange,getISTDateKey}=require('./utils/notificationDates');
  assert.ok((await EmailLog.collection.indexes()).some(i=>i.name==='unique_user_email_type_date'&&i.unique===true&&JSON.stringify(i.key)===JSON.stringify({user:1,type:1,date:1})));
  global.fetch=async()=>{throw new Error('Real HTTP blocked');};
  const service=require('./services/notificationService');
  const specs=[['due_today','dueToday','sendDueTodayEmail','dueTodayCron','runDueTodayCron',0],['due_tomorrow','dueTomorrow','sendDueTomorrowEmail','dueTomorrowCron','runDueTomorrowCron',1],['overdue','overdueReminder','sendOverdueEmail','overdueCron','runOverdueCron',-1]];
  let requests=[],passed=0;
  for(const s of specs) service[s[2]]=async(user,txs)=>{requests.push({user,txs});return true;};
  const ids=[new mongoose.Types.ObjectId(),new mongoose.Types.ObjectId()];
  const tag=crypto.randomUUID();
  const RealDate=Date;
  const pass=(type,name)=>console.log(`PASS ${++passed}: ${type}: ${name}`);
  try {
    for(const [i,id] of ids.entries()) await User.create({_id:id,email:`security-${i}-${tag}@example.com`,name:`SECURITY-${i}-${tag}`,phone:'0000000000',password:crypto.randomBytes(64).toString('hex'),notifications:{dueToday:true,dueTomorrow:true,overdueReminder:true}});
    for(const [type,pref,method,file,fn,offset] of specs){
      const run=require('./cron/'+file)[fn];
      const filter={user:ids[0],type};
      const reset=async()=>{await EmailLog.deleteMany({user:{$in:ids},type});requests=[];};
      const date=new RealDate();
      const fixture=await Transaction.create({user:ids[0],person_name:tag,transaction_type:'normal',type:'incoming',principal_amount:1000,base_interest:0,remaining_balance:1000,start_date:getDueDateRange(-10,1,date).start,due_date:getDueDateRange(offset,1,date).start,status:'pending'});
      const originalFind=User.find;
      const originalTxFind=Transaction.find;
      const invoke=async(n,rollover=false,multi=false)=>{
        let checks=0;
        const start=new RealDate();
        let clock=start.getTime();
        // Only zero-argument Date construction and Date.now are simulated.
        class FakeDate extends RealDate {constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
        try {
          if(rollover) global.Date=FakeDate;
          if(multi){const users=await originalFind.call(User,{_id:{$in:ids}});User.find=async()=>ids.map(id=>users.find(u=>String(u._id)===String(id)));}
          return await run(String(ids[0]),false,{runDate:new Date(start.getTime()),assertExecution:async()=>{if(++checks===n){await Promise.resolve();if(rollover){clock+=86400000;return true;}throw new Error('Simulated lock database failure');}return true;}});
        }finally{global.Date=RealDate;User.find=originalFind;}
      };
      const blocked=r=>{assert.equal(r.success,false);assert.equal(r.interrupted,true);assert.equal(requests.length,0);};
      await reset(); blocked(await invoke(3));assert.equal(await EmailLog.countDocuments(filter),0);pass(type,'Lock exception before reservation');
      await reset(); blocked(await invoke(4));let log=await EmailLog.findOne(filter);assert.equal(log.status,'retryable');assert.equal(log.attempts,1);pass(type,'Lock exception after reservation');
      await reset(); blocked(await invoke(3,true));assert.equal(await EmailLog.countDocuments(filter),0);pass(type,'IST rollover before reservation');
      await reset(); blocked(await invoke(4,true));log=await EmailLog.findOne(filter);assert.equal(log.status,'retryable');pass(type,'IST rollover after reservation');
      await reset();
      // Simulate a multi-user scan using only our two temporary accounts.
      const other=await Transaction.create({user:ids[1],person_name:tag,transaction_type:'normal',type:'incoming',principal_amount:1000,base_interest:0,remaining_balance:1000,start_date:getDueDateRange(-10,1,date).start,due_date:getDueDateRange(offset,1,date).start,status:'pending'});
      blocked(await invoke(4,false,true));assert.equal(await EmailLog.countDocuments({user:ids[1],type}),0);pass(type,'No further delivery after interruption');
      await Transaction.deleteOne({_id:other._id,user:ids[1]});
      await reset();
      // Inject a settled transaction at the query boundary to test the cron filter,
      // without assuming the persisted loan settlement schema.
      try {Transaction.find=async function(query){assert.equal(String(query.user),String(ids[0]));return [{...fixture.toObject(),loan_settlement:{settled:true}}];};const r=await run(String(ids[0]));assert.equal(r.success,true);assert.equal(r.sent,0);assert.equal(requests.length,0);assert.equal(await EmailLog.countDocuments(filter),0);}finally{Transaction.find=originalTxFind;}
      pass(type,'Settled-loan marker excluded at cron boundary');
      await reset();blocked(await invoke(4));log=await EmailLog.findOne(filter);
      assert.equal((await run(String(ids[0]),true)).sent,0);assert.equal(requests.length,0);
      assert.equal((await EmailLog.updateOne({_id:log._id,...filter,status:'retryable',attempts:1},{$set:{nextRetryAt:new RealDate(RealDate.now()-1000)}})).modifiedCount,1);
      const r=await run(String(ids[0]),true);assert.equal(r.success,true);assert.equal(r.sent,1);assert.equal(requests.length,1);assert.equal(String(requests[0].user._id),String(ids[0]));assert.equal(requests[0].user.email,`security-0-${tag}@example.com`);assert.ok(requests[0].txs.length);for(const tx of requests[0].txs)assert.equal(String(tx.user),String(ids[0]));log=await EmailLog.findOne(filter);assert.equal(log.status,'sent');assert.equal(log.attempts,2);await run(String(ids[0]));assert.equal(requests.length,1);pass(type,'Interrupted reservation recovered without duplicate');
      await Transaction.deleteOne({_id:fixture._id,user:ids[0]});
    }
    assert.equal(passed,21);
  }finally{
    global.Date=RealDate;
    console.log('Temporary logs removed:',(await EmailLog.deleteMany({user:{$in:ids}})).deletedCount);
    console.log('Temporary transactions removed:',(await Transaction.deleteMany({user:{$in:ids}})).deletedCount);
    console.log('Temporary users removed:',(await User.deleteMany({_id:{$in:ids}})).deletedCount);
  }
  console.log(`ALL ${passed} TESTS PASSED`);
}
main().catch(e=>{console.error('TEST FAILED:',e.name,e.message);process.exitCode=1;}).finally(()=>mongoose.disconnect());
