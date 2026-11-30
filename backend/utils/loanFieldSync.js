const { getLoanFinancials } = require("./loanFinancials");

const getLoanSyncFields = (loan) => {
  const financials = getLoanFinancials(loan);

  let latestPaymentDate = null;

  const includePaymentDate = (value) => {
    if (!value) {
      throw new Error("Missing loan payment date");
    }

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {
      throw new Error("Invalid loan payment date");
    }

    if (!latestPaymentDate || date > latestPaymentDate) {
      latestPaymentDate = date;
    }
  };

  // Find the latest actual EMI payment date
  for (const emi of loan.emi_history || []) {
    includePaymentDate(emi.paid_date);
  }

  let completionDate = null;

  // Settled loan
  if (financials.isSettled) {
    const settlementDate = new Date(
      loan.loan_settlement.closed_at
    );

    completionDate = settlementDate;

    // Zero-value settlements are closures, not cash payments
    if (financials.settlementAmount > 0) {
      includePaymentDate(settlementDate);
    }
  }

  // Fully paid regular loan
  else if (financials.isClosed) {
    completionDate = latestPaymentDate;
  }

  return {
    total_paid_amount: financials.actualReceived,
    remaining_balance: financials.outstandingAmount,
    last_payment_date: latestPaymentDate,
    paid_date: completionDate,
  };
};

module.exports = {
  getLoanSyncFields,
};