const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const { finished } = require('stream/promises');
const { randomUUID } = require('crypto');
const { getLoanFinancials } = require('../utils/loanFinancials');
const { getLoanSummary } = require('../utils/loanSummary');
const { toPaise, fromPaise, safeAdd } = require('../utils/money');

const money = n => `Rs. ${n.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const date = v => v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toLocaleDateString('en-GB', {timeZone:'Asia/Kolkata'}) : '-';
const text = v => String(v ?? '-').replace(/[\x00-\x1f\x7f]/g, ' ');
const amount = (v, name) => fromPaise(toPaise(v, name));
const add = (a,b) => fromPaise(safeAdd(toPaise(a),toPaise(b)));

function nonLoan(tx) {
  const principal = amount(tx.principal_amount, 'principal');
  if (tx.transaction_type === 'normal') {
    const paid = amount(tx.paid_amount ?? 0, 'paid amount');
    return {principal, paid, outstanding: fromPaise(Math.max(0,toPaise(principal)-toPaise(paid)))};
  }
  const closed = tx.status === 'paid';
  const extensions = closed ? (tx.final_extensions ?? tx.extensions ?? []) : (tx.extensions ?? []);
  let interest = amount(tx.base_interest ?? 0, 'base interest');
  if (closed) {
    interest = amount(tx.final_interest, 'final interest');
    if (amount(tx.final_total, 'final total') !== add(principal,interest)) throw new Error('Inconsistent final rotation total');
  } else {
    for (const ext of extensions) {
      const extra = amount(ext.extra_interest ?? 0, 'extension interest');
      interest = ext.interest_paid ? extra : add(interest,extra);
    }
  }
  const total = add(principal,interest);
  return {principal, interest, extensions, paid:closed?total:0, outstanding:closed?0:total};
}

async function generateMonthlyStatement(user, transactions) {
  const owner = String(user?._id ?? '');
  if (!/^[a-f0-9]{24}$/i.test(owner) || !Array.isArray(transactions) || transactions.some(tx => !tx || String(tx.user?._id ?? tx.user ?? '') !== owner)) {
    throw new Error('Monthly statement ownership validation failed');
  }
  const groups = ['normal','rotation','loan'];
  if (transactions.some(tx => !groups.includes(tx.transaction_type))) throw new Error('Unsupported transaction category');
  const summary = getLoanSummary(transactions);
  if (!summary.isComplete) throw new Error('Monthly statement contains invalid loan records');
  const records = transactions.map(tx => ({tx, f:tx.transaction_type === 'loan' ? getLoanFinancials(tx) : nonLoan(tx)}));
  const tempDir = path.join(__dirname,'../temp');
  await fs.promises.mkdir(tempDir,{recursive:true,mode:0o700});
  const filePath = path.join(tempDir,`${owner}-${randomUUID()}-statement.pdf`);
  const doc = new PDFDocument({size:'A4',layout:'landscape',margin:36,bufferPages:true});
  const stream = fs.createWriteStream(filePath,{flags:'wx',mode:0o600});
  doc.on('error', e => stream.destroy(e));
  const completed = finished(stream);
  completed.catch(()=>{});
  try {
    doc.pipe(stream);
    const width = doc.page.width-72;
    const line = (s, size=11, bold=false) => {
      doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor('#172b46');
      doc.text(text(s),36,doc.y,{width});
    };
    const ensure = h => {if(doc.y+h>doc.page.height-55) doc.addPage();};
    const heading = s => {ensure(55); doc.moveDown(0.5); line(s,16,true); doc.moveDown(0.3);};
    const field = (k,v) => {ensure(22); line(`${k}: ${v}`);};
    const financial = (k,v) => field(k,money(v));
    line('VRinLoop Monthly Financial Statement',23,true);
    field('Generated',date(new Date())); field('User',text(user.name));
    line('Account snapshot of all supplied records (not monthly-only cash flow).',10);
    heading('ACCOUNT SUMMARY');
    field('Transactions',transactions.length);
    field('Open / closed transactions',`${transactions.filter(t=>t.status!=='paid').length} / ${transactions.filter(t=>t.status==='paid').length}`);
    for(const group of groups) field(group.toUpperCase(),records.filter(r=>r.tx.transaction_type===group).length);
    heading('LOAN FINANCIAL OVERVIEW');
    field('Active / completed / settled',`${summary.activeLoans} / ${summary.completedLoans} / ${summary.settledLoans}`);
    field('Completed / remaining / cancelled EMIs',`${summary.completedEmis} / ${summary.remainingEmis} / ${summary.cancelledEmis}`);
    for(const [label,key] of [['Principal','principal'],['Contractual repayment','contractualRepayment'],['Scheduled repayment','scheduledRepayment'],['EMI payments','emiPaidAmount'],['Penalties received','penaltyPaidAmount'],['Settlement received','settlementAmount'],['Waived amount (not cash)','waivedAmount'],['Actual received','actualReceived'],['Outstanding','outstandingAmount'],['Realized profit/loss','realizedProfitLoss'],['Projected profit/loss','projectedProfitLoss']]) financial(label,summary[key]);
    for(const group of groups) {
      const selected=records.filter(r=>r.tx.transaction_type===group);
      if(!selected.length) continue;
      doc.addPage(); heading(`${group.toUpperCase()} STATEMENTS`);
      for(const {tx,f} of selected) {
        heading(`${text(tx.person_name)} | ${text(tx.type)} | ${group==='loan'?(f.isSettled?'Settled':f.isClosed?'Completed':'Active'):text(tx.status)}`);
        field('Transaction ID',text(tx._id)); field('Start',date(tx.start_date)); field('Due',group==='loan'&&f.isClosed?'-':date(tx.status==='paid'&&group==='rotation'?(tx.final_due_date??tx.due_date):tx.due_date));
        financial('Principal',f.principal);
        if(group==='loan') {
          field('Duration (months)',f.duration); financial('EMI amount',f.emiAmount);
          field('Completed / remaining / cancelled EMIs',`${f.completedEmis} / ${f.remainingEmis} / ${f.cancelledEmis}`);
          for(const [label,key] of [['Base interest','baseInterest'],['Contractual repayment','contractualRepayment'],['Scheduled repayment','scheduledRepayment'],['EMI payments','emiPaidAmount'],['Penalties received','penaltyPaidAmount'],['Settlement received','settlementAmount'],['Waived amount (not cash)','waivedAmount'],['Actual repayment','actualRepayment'],['Actual received','actualReceived'],['Outstanding','outstandingAmount'],['Net cash position','netCashPosition'],['Projected profit/loss','projectedProfitLoss']]) financial(label,f[key]);
          if(f.isClosed) financial('Final profit/loss',f.finalProfitLoss);
          if(f.isSettled) {field('Settlement date',date(f.settlementDate)); field('Settlement reason',text(f.settlementReason||'-'));}
          heading('EMI payment history');
          for(const emi of [...tx.emi_history].sort((a,b)=>a.month_number-b.month_number)) field(`EMI ${emi.month_number}`,`${money(emi.amount)} | Penalty ${money(emi.penalty_amount??0)} | ${text(emi.status)} | ${date(emi.paid_date)} | Late days: ${text(emi.late_days??0)}`);
        } else {
          if(group==='rotation') financial('Current/final interest',f.interest);
          financial('Recorded paid amount',f.paid); financial('Outstanding',f.outstanding);
          if(group==='normal') {
            heading('Installment history');
            for(const [i,inst] of (tx.installments??[]).entries()) field(`Payment ${i+1}`,`${money(amount(inst.amount,'installment'))} | ${date(inst.date)}`);
          } else {
            line('Historical interest payments not separately recorded are excluded.',10);
            heading('Extension history');
            for(const [i,ext] of f.extensions.entries()) field(`Extension ${i+1}`,`${money(amount(ext.extra_interest??0,'extension interest'))} | Prior interest ${ext.interest_paid?'paid':'not paid'} | ${date(ext.old_due_date)} to ${date(ext.new_due_date)}`);
          }
        }
        doc.moveDown(0.5);
      }
    }
    const pages=doc.bufferedPageRange();
    for(let i=pages.start;i<pages.start+pages.count;i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(`VRinLoop | Confidential | Page ${i-pages.start+1} of ${pages.count}`,36,doc.page.height-30,{width,align:'center',lineBreak:false});
    }
    doc.end(); await completed; return filePath;
  } catch(error) {
    doc.destroy(); stream.destroy(); await completed.catch(()=>{});
    await fs.promises.unlink(filePath).catch(e=>{if(e.code!=='ENOENT') console.error('Incomplete PDF cleanup failed:',e.message);});
    throw error;
  }
}
module.exports = {generateMonthlyStatement};
