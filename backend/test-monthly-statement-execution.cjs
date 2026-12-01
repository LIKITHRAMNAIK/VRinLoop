const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs/promises');
async function main() {
  const config = require('dotenv').config({path:path.join(__dirname,'.env.test'),override:true});
  assert.ok(!config.error && config.parsed?.MONGO_URI);
  process.env.NODE_ENV='test';
  process.env.ENABLE_CRON='false';
  process.env.ENABLE_TEST_EMAIL='false';
  global.fetch=async()=>{throw new Error('Real HTTP blocked');};
  const uri=new URL(process.env.MONGO_URI);
  assert.equal(uri.protocol,'mongodb+srv:');
  assert.equal(uri.username,'vrinloop_test_user');
  assert.equal(uri.pathname,'/vrinloop_test');
  await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});
  assert.equal(mongoose.connection.name,'vrinloop_test');
  const User=require('./models/User');
  const Transaction=require('./models/Transaction');
  const EmailLog=require('./models/EmailLog');
  const {getDueDateRange,getISTMonthKey}=require('./utils/notificationDates');
  assert.ok((await EmailLog.collection.indexes()).some(i=>i.name==='unique_user_email_type_date' && i.unique===true && JSON.stringify(i.key)===JSON.stringify({user:1,type:1,date:1})));
  const a=new mongoose.Types.ObjectId(), b=new mongoose.Types.ObjectId(), ids=[a,b];
  const tag=crypto.randomUUID(), email=`monthly-${tag}@example.com`;
  const filter={user:a,type:'monthly_statement'};
  const pdfService=require('./services/pdfService');
  const realGenerate=pdfService.generateMonthlyStatement;
  const realUnlink=fs.unlink;
  let files=[], requests=[], selected=[], generated=0, passed=0, pdfFailure=false, deliveryFailure=false;
  const allFiles=new Set();
  pdfService.generateMonthlyStatement=async(user,tx)=>{
    assert.equal(String(user._id),String(a));
    selected=tx;
    if(pdfFailure) throw new Error('Mock PDF failure');
    const file=await realGenerate(user,tx);
    files.push(file); allFiles.add(file); generated++;
    return file;
  };
  const mailPath=require.resolve('./utils/sendMail');
  require(mailPath);
  require.cache[mailPath].exports=async(to,subject,html,file)=>{
    requests.push({to,subject,html,file});
    assert.equal(to,email);
    assert.equal((await fs.readFile(file)).subarray(0,5).toString(),'%PDF-');
    if(deliveryFailure) throw Object.assign(new Error('Mock rate limit'),{deliveryState:'retryable',httpStatus:429,retryAfterMs:1800000});
    return true;
  };
  const {runMonthlyStatementCron:run}=require('./cron/monthlyStatementCron');
  const execute=(options={},retry=false)=>run(String(a),retry,options);
  const pass=name=>console.log(`PASS ${++passed}: ${name}`);
  const reset=async()=>{await EmailLog.deleteMany(filter); files=[];requests=[];selected=[];generated=0;};
  const removed=async()=>{assert.ok(files.length>0);for(const file of files)await assert.rejects(()=>fs.access(file),e=>e.code==='ENOENT');};
  const stopAt=(n,throws=false)=>{let checks=0;return {assertExecution:async()=>{if(++checks===n){if(throws)throw new Error('Mock lock failure');return false;}return true;}};};
  console.log('Isolated database verified. All email delivery mocked.');
  try {
    for(const id of ids)await User.create({_id:id,email:id===a?email:`other-${tag}@example.com`,name:'MONTHLY-'+tag,phone:'0000000000',password:crypto.randomBytes(64).toString('hex'),notifications:{monthlyStatement:true}});
    for(const [owner,offset,paid] of [[a,-90,false],[a,-2,true],[b,-1,false]])await Transaction.create({user:owner,person_name:`MONTHLY-${owner}-${offset}`,transaction_type:'normal',type:'incoming',principal_amount:1000,base_interest:0,remaining_balance:paid?0:1000,paid_amount:paid?1000:0,total_paid_amount:paid?1000:0,start_date:getDueDateRange(-100,1).start,due_date:getDueDateRange(offset,1).start,status:paid?'paid':'pending'});
    let r=await run();assert.equal(r.success,false);assert.equal(requests.length,0);pass('Missing test user blocked');
    r=await execute(stopAt(1));assert.equal(r.interrupted,true);assert.equal(generated,0);pass('Execution blocked without valid lock');
    r=await execute(stopAt(4));assert.equal(r.interrupted,true);assert.equal(generated,0);assert.equal(await EmailLog.countDocuments(filter),0);pass('Lock loss before PDF generation');
    r=await execute(stopAt(5));assert.equal(r.interrupted,true);assert.equal(generated,1);assert.equal(requests.length,0);assert.equal(await EmailLog.countDocuments(filter),0);await removed();pass('Lock loss after PDF generation');
    await reset();r=await execute(stopAt(6));assert.equal(r.interrupted,true);assert.equal(r.retryable,1);assert.equal(requests.length,0);let log=await EmailLog.findOne(filter);assert.equal(log.status,'retryable');await removed();pass('Lock loss after reservation');
    r=await execute({},true);assert.equal(r.success,true);assert.equal(requests.length,0);assert.equal(generated,1);pass('Interrupted reservation respects retry delay');
    await EmailLog.updateOne({...filter,_id:log._id},{$set:{nextRetryAt:new Date(Date.now()-1000)}});r=await execute({},true);assert.equal(r.success,true);assert.equal(r.sent,1);assert.equal(requests.length,1);log=await EmailLog.findOne(filter);assert.equal(log.status,'sent');assert.equal(log.attempts,2);pass('Interrupted email successfully recovered');
    r=await execute();assert.equal(r.success,true);assert.equal(r.sent,0);assert.equal(requests.length,1);assert.equal(generated,2);pass('Duplicate monthly email blocked');
    await reset();r=await execute({runDate:new Date(Date.now()-40*86400000)});assert.equal(r.interrupted,true);assert.equal(requests.length,0);pass('Expired IST month blocked');
    const originalFind=Transaction.find;try{Transaction.find=async()=>{throw new Error('Mock query failure');};r=await execute();assert.equal(r.success,false);assert.ok(r.processingErrors>0);assert.equal(generated,0);pass('Database query failure handling');}finally{Transaction.find=originalFind;}
    pdfFailure=true;try{r=await execute();assert.equal(r.success,false);assert.ok(r.processingErrors>0);assert.equal(await EmailLog.countDocuments(filter),0);assert.equal(requests.length,0);pass('PDF generation failure handling');}finally{pdfFailure=false;}
    r=await execute();assert.equal(r.success,true);assert.equal(r.sent,1);assert.equal(generated,1);assert.equal(requests.length,1);pass('Successful PDF generation');
    assert.equal(requests[0].to,email);pass('Correct recipient email');
    assert.equal(selected.length,2);assert.ok(selected.every(tx=>String(tx.user)===String(a)));assert.equal(await EmailLog.countDocuments({user:b}),0);pass('Other account transactions excluded from PDF input');
    assert.ok(selected.some(tx=>tx.due_date.getTime()===getDueDateRange(-90,1).start.getTime()));pass('Historical transactions included');
    assert.ok(selected.some(tx=>tx.status==='paid'));pass('Paid transactions included');
    await removed();pass('Temporary PDF deleted after success');
    await reset();r=await execute(stopAt(5));assert.equal(r.interrupted,true);assert.equal(requests.length,0);await removed();pass('Temporary PDF deleted after interruption');
    await reset();deliveryFailure=true;try{r=await execute();assert.equal(r.retryable,1);assert.equal(requests.length,1);await removed();pass('Temporary PDF deleted after delivery failure');}finally{deliveryFailure=false;}
    await reset();await User.updateOne({_id:a},{$set:{'notifications.monthlyStatement':false,'notifications.dueToday':true}});r=await execute();assert.equal(r.success,true);assert.equal(r.usersFound,0);assert.equal(generated,0);assert.equal(requests.length,0);pass('Independent monthly preference');
    await User.updateOne({_id:a},{$set:{'notifications.monthlyStatement':true}});r=await execute();assert.equal(r.sent,1);log=await EmailLog.findOne(filter);assert.equal(log.date,getISTMonthKey());pass('Correct monthly reservation key');
    await reset();await EmailLog.create({...filter,date:getISTMonthKey()+'-02',status:'sent',attempts:1,sentAt:new Date()});r=await execute();assert.equal(r.success,true);assert.equal(generated,0);assert.equal(requests.length,0);assert.equal(await EmailLog.countDocuments(filter),1);pass('Legacy monthly duplicate protection');
    await reset();r=await execute(stopAt(6,true));assert.equal(r.success,false);assert.equal(r.interrupted,true);assert.equal(r.retryable,1);assert.equal(requests.length,0);await removed();pass('Lock verification exception handling');
    await reset();try{fs.unlink=async file=>{if(allFiles.has(file))throw Object.assign(new Error('Mock cleanup failure'),{code:'EACCES'});return realUnlink(file);};r=await execute();assert.equal(r.success,false);assert.equal(r.cleanupErrors,1);assert.equal(r.sent,1);assert.equal((await EmailLog.findOne(filter)).status,'sent');assert.equal(requests.length,1);}finally{fs.unlink=realUnlink;}r=await execute();assert.equal(r.sent,0);assert.equal(requests.length,1);pass('PDF cleanup failure reported without duplicate delivery');
    console.log(`\nALL ${passed} TESTS PASSED`);
  } finally {
    fs.unlink=realUnlink;
    for(const file of allFiles){try{await realUnlink(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
    console.log('Temporary logs removed:',(await EmailLog.deleteMany({user:{$in:ids}})).deletedCount);
    console.log('Temporary transactions removed:',(await Transaction.deleteMany({user:{$in:ids}})).deletedCount);
    console.log('Temporary users removed:',(await User.deleteMany({_id:{$in:ids}})).deletedCount);
  }
}
main().catch(e=>{console.error('TEST FAILED:',e.name);if(e.name==='AssertionError')console.error(e.message);process.exitCode=1;}).finally(()=>mongoose.disconnect());
