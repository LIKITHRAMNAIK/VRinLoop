const sendMail = require("../utils/sendMail");
const { getISTOverdueDays } = require("../utils/notificationDates");
const { getLoanFinancials } = require("../utils/loanFinancials");
const escapeText = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const assertOwner = (user, tx) => {
  if (!user?._id || !user.email || !tx?.user || String(user._id) !== String(tx.user)) throw new Error("Notification ownership mismatch");
};
const money = value => "Rs. " + Number(value).toLocaleString("en-IN", {maximumFractionDigits: 2});
const line = (label, value) => `<p>${label}: ${value}</p>`;

const formatDate = (date) => {
  return new Date(date)
    .toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    })
    .replace(/ /g, "-");
};
const getDirection = (tx) => {
  return tx.type === "incoming" ? "IN" : "OUT";
};

const sendNotificationEmail = async ({ email, subject, title, content, propagateErrors = false }) => {
  try {
    const html = `
      <div style="font-family: Arial, sans-serif; padding:20px;">
        <h2 style="color:#2563eb;">
          ${title}
        </h2>

        <div style="font-size:14px; line-height:1.7;">
          ${content}
        </div>

        <br/>

        <p style="margin-top:20px;">
  Regards,
  <br/>
  <b>VRinLoop Team</b>
  <br/>
  Smart Financial Management Platform
</p>
      </div>
    `;

        const emailSent = await sendMail(email, subject, html);

    return emailSent === true;
  } catch (error) {
    if (propagateErrors) {
      throw error;
    }

    console.error("Notification Error:", error.message);

    return false;
  }
};
const buildPaymentContent = async (transactions) => {
    let content = "";
  const now = new Date();

  transactions.forEach((tx) => {
    const overdueDays = getISTOverdueDays(tx.due_date, now);

    const overdueBadge =
      overdueDays > 0
        ? `
      <span
        style="
          color:#dc2626;
          font-weight:bold;
          margin-left:10px;
        "
      >
        Overdue By
        ${overdueDays}
        Day${overdueDays > 1 ? "s" : ""}
      </span>
    `
        : "";

    // NORMAL BLOCK

    if (tx.transaction_type === "normal") {
      // your normal code
      const remaining =
        Math.max(0, Number(tx.principal_amount || 0) - Number(tx.paid_amount || 0));

      content += `
        <div style="margin-bottom:20px;">
          <h3>Normal Payment</h3>

          <p>
  <b
    style="
      font-size:16px;
    "
  >
    ${escapeText(tx.person_name)}
    (${getDirection(tx)})
  </b>

  ${overdueBadge}
</p>


          <p>
Principal:
Rs. ${Number(tx.principal_amount || 0).toLocaleString("en-IN")}
</p>

<p>
Paid:
Rs. ${Number(tx.paid_amount || 0).toLocaleString("en-IN")}
</p>

<p>
Remaining:
Rs. ${Number(remaining || 0).toLocaleString("en-IN")}
</p>

<p>
Due Date:
${formatDate(tx.due_date)}
</p>
        </div>
        <hr/>
      `;
    }

    // ROTATION BLOCK

    if (tx.transaction_type === "rotation") {
      let totalInterest = Number(tx.base_interest || 0);

      let addedInterest = 0;

      tx.extensions?.forEach((ext) => {
        if (ext.interest_paid) {
          totalInterest = Number(ext.extra_interest || 0);

          addedInterest = Number(ext.extra_interest || 0);
        } else {
          totalInterest += Number(ext.extra_interest || 0);

          addedInterest += Number(ext.extra_interest || 0);
        }
      });

      const finalTotal = Number(tx.principal_amount || 0) + totalInterest;

      const latestDueDate =
        tx.extensions?.length > 0
          ? tx.extensions[tx.extensions.length - 1].new_due_date
          : tx.due_date;

      content += `
    <div style="margin-bottom:20px;">

      <h3>Rotation Payment</h3>

      <p>
  <b
    style="
      font-size:16px;
    "
  >
    ${escapeText(tx.person_name)}
(${getDirection(tx)})
  </b>

  ${overdueBadge}
</p>

      <p>
        Principal:
        Rs. ${Number(tx.principal_amount).toLocaleString("en-IN")}
      </p>

      <p>
        Base Interest:
        Rs. ${Number(tx.base_interest).toLocaleString("en-IN")}
      </p>

      <p>
        Extensions:
        ${tx.extensions?.length || 0}
      </p>

      <p>
        Added Interest:
        Rs. ${addedInterest.toLocaleString("en-IN")}
      </p>

      <p>
        Total Interest:
        Rs. ${totalInterest.toLocaleString("en-IN")}
      </p>

      <p>
        Final Total:
        Rs. ${finalTotal.toLocaleString("en-IN")}
      </p>

      <p>
        Due Date:
${formatDate(latestDueDate)}
      </p>

    </div>

    <hr/>
  `;
    }

    // LOAN BLOCK

    if (tx.transaction_type === "loan") {
      const f = getLoanFinancials(tx);
      if (f.isClosed) return;
      content += `
    <div style="margin-bottom:20px;">
      <h3>Loan EMI</h3>

      <p>
  <b
    style="
      font-size:16px;
    "
  >
    ${escapeText(tx.person_name)}
(${getDirection(tx)})
  </b>

  ${overdueBadge}
</p>

      <p>
EMI Amount:
Rs. ${Number(tx.emi_amount || 0).toLocaleString("en-IN")}
</p>

<p>
Remaining EMI:
${f.remainingEmis}
</p>

<p>
Completed EMI:
${f.completedEmis}
</p>

<p>
Due Date:
${formatDate(tx.due_date)}
</p>
    </div>
    <hr/>
  `;
    }
  });

  return content;
};

const sendDueTomorrowEmail = async (user, transactions) => {
  const content = await buildPaymentContent(transactions);

  return sendNotificationEmail({
    propagateErrors: true,
    email: user.email,

    subject: "Payments Due Tomorrow",

    title: "Due Tomorrow Reminder",

    content,
  });
};

const sendDueTodayEmail = async (user, transactions) => {
  const content = await buildPaymentContent(transactions);

  return sendNotificationEmail({
    propagateErrors: true,
    email: user.email,

    subject: "Payments Due Today",

    title: "Payments Due Today",

    content,
  });
};

const sendOverdueEmail = async (user, transactions) => {
  const warning = `
    <div
      style="
        background:#fee2e2;
        padding:12px;
        border-radius:8px;
        border:1px solid #ef4444;
        margin-bottom:20px;
      "
    >
      <b>
        Action Required
      </b>

      <br/><br/>

      One or more payments are overdue.
    </div>
  `;

  const content = warning + (await buildPaymentContent(transactions));

  return sendNotificationEmail({
    propagateErrors: true,
    email: user.email,

    subject: "Overdue Payments Reminder",

    title: "Overdue Payments",

    content,
  });
};

const sendWeeklyUpcomingEmail = async (user, transactions) => {
  const content = await buildPaymentContent(transactions);

  return sendNotificationEmail({
    propagateErrors: true,
    email: user.email,

    subject: "Upcoming Payments This Week",

    title: "Upcoming Payments (Monday-Sunday)",

    content,
  });
};

const sendInstallmentPaymentEmail = async (user, tx, installmentAmount) => {
  const installmentNumber = tx.installments.filter(
    (i) => Number(i.amount) > 0,
  ).length;

  const remaining = Number(tx.principal_amount) - Number(tx.paid_amount);

  return sendNotificationEmail({
    email: user.email,

    subject: "Installment Payment Recorded",

    title: "Installment Payment Recorded",

    content: `
        <p>
  <b>
    ${escapeText(tx.person_name)}
    (${getDirection(tx)})
  </b>
</p>

        <p>
  Payments Recorded:
  ${installmentNumber}
</p>

        <p>
          Amount Paid:
          Rs. ${Number(installmentAmount).toLocaleString("en-IN")}
        </p>

        <p>
          Total Paid:
          Rs. ${Number(tx.paid_amount).toLocaleString("en-IN")}
        </p>

        <p>
          Remaining:
          Rs. ${remaining.toLocaleString("en-IN")}
        </p>

        <p>
          Payment Date:
          ${formatDate(new Date())}
        </p>
      `,
  });
};

const sendNormalCompletedEmail = async (
  user,
  tx,
  finalPaymentAmount
) => {
  const installmentNumber = tx.installments.filter(
    (i) => Number(i.amount) > 0
  ).length;

  const remaining = Math.max(
    0,
    Number(tx.principal_amount) - Number(tx.paid_amount)
  );

  return sendNotificationEmail({
    email: user.email,

    subject: "Normal Payment Completed",

    title: "Normal Payment Completed",

    content: `
      <p>
        <b>
          ${escapeText(tx.person_name)}
          (${getDirection(tx)})
        </b>
      </p>

      <p>
        Principal Amount:
        Rs. ${Number(tx.principal_amount).toLocaleString("en-IN")}
      </p>

      <p>
        Payments Recorded:
        ${installmentNumber}
      </p>

      <p>
        Final Payment:
        Rs. ${Number(finalPaymentAmount).toLocaleString("en-IN")}
      </p>

      <p>
        Total Paid:
        Rs. ${Number(tx.paid_amount).toLocaleString("en-IN")}
      </p>

      <p>
        Remaining:
        Rs. ${remaining.toLocaleString("en-IN")}
      </p>

      <p>
        Status:
        <b style="color: green;">Fully Paid</b>
      </p>

      <p>
        Completed On:
        ${formatDate(tx.paid_date)}
      </p>
    `,
  });
};

const sendRotationCompletedEmail = async (
  user,
  tx,
  totalInterest,
  finalTotal,
) => {
  let addedInterest = 0;

  tx.final_extensions?.forEach((ext) => {
    addedInterest += Number(ext.extra_interest || 0);
  });

  return sendNotificationEmail({
    email: user.email,

    subject: "Rotation Payment Completed",

    title: "Rotation Payment Completed",

    content: `
        <b>
  ${escapeText(tx.person_name)}
  (${getDirection(tx)})
</b>

        <p>
          Principal:
          Rs. ${Number(tx.principal_amount).toLocaleString("en-IN")}
        </p>

        <p>
          Base Interest:
          Rs. ${Number(tx.base_interest).toLocaleString("en-IN")}
        </p>

        <p>
          Extensions:
          ${tx.final_extensions?.length || 0}
        </p>

        <p>
          Added Interest:
          Rs. ${addedInterest.toLocaleString("en-IN")}
        </p>

        <p>
          Total Interest:
          Rs. ${totalInterest.toLocaleString("en-IN")}
        </p>

        <p>
          Final Total:
          Rs. ${finalTotal.toLocaleString("en-IN")}
        </p>

        <p>
          Completed On:
          ${formatDate(tx.paid_date)}
        </p>
      `,
  });
};

const sendRotationExtendedEmail = async (
  user,
  tx,
  extension,
  totalInterest,
  finalTotal,
) => {
  return sendNotificationEmail({
    email: user.email,

    subject: "Rotation Payment Extended",

    title: "Rotation Payment Extended",

    content: `
        <b>
  ${escapeText(tx.person_name)}
  (${getDirection(tx)})
</b>

        <p>
          Old Due Date:
          ${formatDate(extension.old_due_date)}
        </p>

        <p>
          New Due Date:
          ${formatDate(extension.new_due_date)}
        </p>

        <p>
          Additional Interest:
          Rs. ${Number(extension.extra_interest).toLocaleString("en-IN")}
        </p>

        <p>
          Last Interest Paid:
          ${extension.interest_paid ? "Yes" : "No"}
        </p>

        <p>
          Updated Total Interest:
          Rs. ${totalInterest.toLocaleString("en-IN")}
        </p>

        <p>
          Updated Total Amount:
          Rs. ${finalTotal.toLocaleString("en-IN")}
        </p>
      `,
  });
};

const loanSummaryContent = (tx, f) => [
  line("Person", escapeText(tx.person_name)),
  line("Principal", money(f.principal)),
  line("Contractual repayment", money(f.contractualRepayment)),
  line("Scheduled repayment", money(f.scheduledRepayment)),
  line("Monthly EMI", money(f.emiAmount)),
  line("Completed EMIs", f.completedEmis),
  line("Remaining EMIs", f.remainingEmis),
  line("Cancelled EMIs", f.cancelledEmis),
  line("EMI payments received", money(f.emiPaidAmount)),
  line("Penalties received", money(f.penaltyPaidAmount)),
  line("Settlement received", money(f.settlementAmount)),
  line("Waived amount (not received)", money(f.waivedAmount)),
  line("Actual received", money(f.actualReceived)),
  line("Outstanding", money(f.outstandingAmount)),
  line(f.isClosed ? "Final profit/loss" : "Projected profit/loss", money(f.isClosed ? f.finalProfitLoss : f.projectedProfitLoss))
].join("");
const sendLoanCreatedEmail = async (user, tx, loanMode) => {
  const f = getLoanFinancials(tx);
  return sendNotificationEmail({email:user.email, subject:"Loan Creation Confirmation", title:"Loan Creation Confirmation", content:line("Entry type",loanMode === "existing" ? "Existing loan" : "New loan") + loanSummaryContent(tx,f) + line("Next due date", f.isClosed ? "Not applicable" : formatDate(tx.due_date))});
};
const sendLoanEmiPaymentEmail = async (user, tx, emiCount, paidAmount, penaltyAmount = 0) => {
  const f = getLoanFinancials(tx);
  return sendNotificationEmail({email:user.email, subject:"EMI Payment Recorded", title:"EMI Payment Recorded", content:line("EMIs paid this time",emiCount)+line("EMI payment this time",money(paidAmount))+line("Penalty this time",money(penaltyAmount))+line("Total received this time",money(paidAmount+penaltyAmount))+loanSummaryContent(tx,f)+line("Next due date",formatDate(tx.due_date))});
};
const sendLoanCompletedEmail = async (user, tx) => {
  const f = getLoanFinancials(tx);
  if (!f.isClosed) throw new Error("Loan is not closed");
  const title = f.isSettled ? "Loan Settlement Confirmation" : "Loan Completion Confirmation";
  const history = [...(tx.emi_history || [])].sort((a,b)=>a.month_number-b.month_number).map(e=>`<tr><td>${Number(e.month_number)}</td><td>${formatDate(e.paid_date)}</td><td>${money(e.amount)}</td><td>${money(e.penalty_amount || 0)}</td><td>${escapeText(e.status || "paid")}</td></tr>`).join("");
  return sendNotificationEmail({email:user.email,subject:title,title,content:loanSummaryContent(tx,f)+(f.isSettled ? line("Settlement date",formatDate(f.settlementDate))+line("Reason",escapeText(f.settlementReason)) : line("Completed on",formatDate(tx.paid_date)))+`<h3>EMI payment history</h3><table border="1" cellpadding="6"><tr><th>EMI</th><th>Date</th><th>Amount</th><th>Penalty</th><th>Status</th></tr>${history}</table><p>No further EMIs are pending.</p>`});
};
const sendLoanSettlementEmail = async (user, tx) => {
  if (!getLoanFinancials(tx).isSettled) throw new Error("Loan is not settled");
  return sendLoanCompletedEmail(user,tx);
};
const ownedPayment = fn => async (user,tx,...args) => { assertOwner(user,tx); return fn(user,tx,...args); };
const ownedReminder = fn => async (user,transactions) => {
  if (!Array.isArray(transactions)) throw new Error("Invalid reminder records");
  transactions.forEach(tx=>assertOwner(user,tx));
  const active = transactions.filter(tx=>tx.status !== "paid" && !tx.loan_settlement);
  if (!active.length) return false;
  return fn(user,active);
};
module.exports = {
  sendNotificationEmail,
  sendDueTomorrowEmail: ownedReminder(sendDueTomorrowEmail),
  sendDueTodayEmail: ownedReminder(sendDueTodayEmail),
  sendOverdueEmail: ownedReminder(sendOverdueEmail),
  sendWeeklyUpcomingEmail: ownedReminder(sendWeeklyUpcomingEmail),
  sendInstallmentPaymentEmail: ownedPayment(sendInstallmentPaymentEmail),
  sendNormalCompletedEmail: ownedPayment(sendNormalCompletedEmail),
  sendRotationCompletedEmail: ownedPayment(sendRotationCompletedEmail),
  sendRotationExtendedEmail: ownedPayment(sendRotationExtendedEmail),
  sendLoanCreatedEmail: ownedPayment(sendLoanCreatedEmail),
  sendLoanEmiPaymentEmail: ownedPayment(sendLoanEmiPaymentEmail),
  sendLoanCompletedEmail: ownedPayment(sendLoanCompletedEmail),
  sendLoanSettlementEmail: ownedPayment(sendLoanSettlementEmail),
};
