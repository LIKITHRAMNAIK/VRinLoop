const {
  toPaise,
  fromPaise,
  safeAdd,
} = require("./money");

const {
  getLoanFinancials,
} = require("./loanFinancials");

const calculateLoanSettlement = (
  loan,
  settlementAmount
) => {
  // ================= LOAN VALIDATION =================

  if (!loan || loan.transaction_type !== "loan") {
    throw new Error("Invalid loan transaction");
  }

  if (loan.status === "paid" || loan.loan_settlement) {
    throw new Error("Loan already closed");
  }

  // ================= SHARED FINANCIAL VALIDATION =================

  const financials = getLoanFinancials(loan);

  if (
    financials.isClosed ||
    financials.isSettled ||
    financials.remainingEmis < 1
  ) {
    throw new Error("Loan already closed");
  }

  // ================= AMOUNT VALIDATION =================

  const settlementPaise = toPaise(
    settlementAmount,
    "settlement amount"
  );

  const outstandingPaise = toPaise(
    financials.outstandingAmount,
    "outstanding amount"
  );

  if (settlementPaise > outstandingPaise) {
    throw new Error(
      "Settlement amount cannot exceed outstanding balance"
    );
  }

  // ================= PREVIOUS PAYMENTS =================

  const previousEmiPaidPaise = toPaise(
    financials.emiPaidAmount,
    "previous EMI payments"
  );

  const previousPenaltyPaidPaise = toPaise(
    financials.penaltyPaidAmount,
    "previous penalty payments"
  );

  // ================= FINAL CALCULATIONS =================

  const waivedPaise = safeAdd(
    outstandingPaise,
    -settlementPaise
  );

  const totalRepaymentPaise = safeAdd(
    previousEmiPaidPaise,
    settlementPaise
  );

  const totalActualPaidPaise = safeAdd(
    totalRepaymentPaise,
    previousPenaltyPaidPaise
  );

  // ================= SETTLEMENT SUMMARY =================

  return {
    amount: fromPaise(settlementPaise),

    outstanding_before: fromPaise(
      outstandingPaise
    ),

    waived_amount: fromPaise(waivedPaise),

    cancelled_emis: financials.remainingEmis,

    previous_emi_paid: fromPaise(
      previousEmiPaidPaise
    ),

    previous_penalty_paid: fromPaise(
      previousPenaltyPaidPaise
    ),

    total_repayment: fromPaise(
      totalRepaymentPaise
    ),

    total_actual_paid: fromPaise(
      totalActualPaidPaise
    ),
  };
};

module.exports = {
  calculateLoanSettlement,
};