const {
  toPaise,
  fromPaise,
  safeAdd,
  safeMultiply,
} = require("./money");

function getLoanFinancials(loan) {
  // ================= LOAN VALIDATION =================

  if (!loan || loan.transaction_type !== "loan") {
    throw new Error("A valid loan transaction is required.");
  }

  if (loan.type !== "outgoing") {
    throw new Error("Unsupported loan direction");
  }

  if (
    !["pending", "paid", "extended", "overdue"].includes(
      loan.status
    )
  ) {
    throw new Error("Invalid loan status");
  }

  // ================= MONETARY VALIDATION =================

  const principalPaise = toPaise(
    loan.principal_amount,
    "principal amount"
  );

  const baseInterestPaise = toPaise(
    loan.base_interest,
    "base interest"
  );

  const emiPaise = toPaise(
    loan.emi_amount,
    "EMI amount"
  );

  if (principalPaise <= 0 || emiPaise <= 0) {
    throw new Error("Invalid loan amount");
  }

  // ================= EMI COUNT VALIDATION =================

  const duration = loan.loan_duration;
  const completedEmis = loan.completed_emi;
  const remainingEmis = loan.remaining_emi;

  if (
    !Number.isSafeInteger(duration) ||
    !Number.isSafeInteger(completedEmis) ||
    !Number.isSafeInteger(remainingEmis) ||
    duration < 1 ||
    completedEmis < 0 ||
    remainingEmis < 0 ||
    completedEmis > duration ||
    remainingEmis > duration
  ) {
    throw new Error("Invalid loan EMI counts");
  }

  // ================= SETTLEMENT VALIDATION =================

  const settlement = loan.loan_settlement ?? null;

  if (
    settlement !== null &&
    (
      typeof settlement !== "object" ||
      Array.isArray(settlement)
    )
  ) {
    throw new Error("Invalid loan settlement");
  }

  const isSettled = settlement !== null;
  const isClosed = loan.status === "paid";

  let cancelledEmis = 0;

  if (isSettled) {
    cancelledEmis = settlement.cancelled_emis;

    if (
      !Number.isSafeInteger(cancelledEmis) ||
      cancelledEmis < 1 ||
      cancelledEmis > duration ||
      !isClosed ||
      remainingEmis !== 0
    ) {
      throw new Error("Inconsistent settlement status");
    }
  }

  if (
    safeAdd(
      safeAdd(completedEmis, remainingEmis),
      cancelledEmis
    ) !== duration
  ) {
    throw new Error("Inconsistent loan EMI details");
  }

  if (
    (isClosed && remainingEmis !== 0) ||
    (!isClosed && remainingEmis === 0)
  ) {
    throw new Error("Inconsistent loan status");
  }

  // ================= EMI HISTORY VALIDATION =================

  const history = loan.emi_history;

  if (
    !Array.isArray(history) ||
    history.length !== completedEmis
  ) {
    throw new Error("Inconsistent EMI payment history");
  }

  let emiPaidPaise = 0;
  let penaltyPaidPaise = 0;

  const recordedMonths = new Set();

  for (const emi of history) {
    if (
      !emi ||
      !Number.isSafeInteger(emi.month_number) ||
      emi.month_number < 1 ||
      emi.month_number > completedEmis ||
      recordedMonths.has(emi.month_number)
    ) {
      throw new Error("Invalid EMI history record");
    }

    recordedMonths.add(emi.month_number);

    emiPaidPaise = safeAdd(
      emiPaidPaise,
      toPaise(emi.amount, "historical EMI amount")
    );

    penaltyPaidPaise = safeAdd(
      penaltyPaidPaise,
      toPaise(
        emi.penalty_amount ?? 0,
        "historical penalty amount"
      )
    );
  }

  // ================= SETTLEMENT AMOUNTS =================

  let settlementPaise = 0;
  let waivedPaise = 0;

  if (isSettled) {
    settlementPaise = toPaise(
      settlement.amount,
      "settlement amount"
    );

    waivedPaise = toPaise(
      settlement.waived_amount,
      "waived amount"
    );

    const outstandingBeforePaise = toPaise(
      settlement.outstanding_before,
      "previous outstanding amount"
    );

    const previousEmiPaidPaise = toPaise(
      settlement.previous_emi_paid,
      "previous EMI payments"
    );

    const previousPenaltyPaidPaise = toPaise(
      settlement.previous_penalty_paid,
      "previous penalty payments"
    );

    if (
      safeAdd(settlementPaise, waivedPaise) !==
        outstandingBeforePaise ||
      outstandingBeforePaise !==
        safeMultiply(emiPaise, cancelledEmis) ||
      previousEmiPaidPaise !== emiPaidPaise ||
      previousPenaltyPaidPaise !== penaltyPaidPaise
    ) {
      throw new Error("Inconsistent settlement amounts");
    }

    if (
      !settlement.closed_at ||
      !Number.isFinite(
        new Date(settlement.closed_at).getTime()
      )
    ) {
      throw new Error("Invalid settlement date");
    }

    if (
      settlement.reason != null &&
      (
        typeof settlement.reason !== "string" ||
        settlement.reason.length > 500
      )
    ) {
      throw new Error("Invalid settlement reason");
    }
  }

  // ================= ORIGINAL LOAN VALUES =================

  const contractualRepaymentPaise = safeAdd(
    principalPaise,
    baseInterestPaise
  );

  const scheduledRepaymentPaise = safeMultiply(
    emiPaise,
    duration
  );

  // ================= ACTUAL FINANCIAL VALUES =================

  const actualRepaymentPaise = safeAdd(
    emiPaidPaise,
    settlementPaise
  );

  const actualReceivedPaise = safeAdd(
    actualRepaymentPaise,
    penaltyPaidPaise
  );

  const outstandingPaise = isClosed
    ? 0
    : safeMultiply(emiPaise, remainingEmis);

  const expectedTotalReceiptsPaise = safeAdd(
    actualReceivedPaise,
    outstandingPaise
  );

  const netCashPositionPaise = safeAdd(
    actualReceivedPaise,
    -principalPaise
  );

  const projectedProfitLossPaise = safeAdd(
    expectedTotalReceiptsPaise,
    -principalPaise
  );

  // ================= FINANCIAL SUMMARY =================

  return {
    principal: fromPaise(principalPaise),

    baseInterest: fromPaise(baseInterestPaise),

    duration,

    emiAmount: fromPaise(emiPaise),

    contractualRepayment: fromPaise(
      contractualRepaymentPaise
    ),

    scheduledRepayment: fromPaise(
      scheduledRepaymentPaise
    ),

    completedEmis,
    remainingEmis,
    cancelledEmis,

    emiPaidAmount: fromPaise(emiPaidPaise),

    penaltyPaidAmount: fromPaise(penaltyPaidPaise),

    settlementAmount: fromPaise(settlementPaise),

    waivedAmount: fromPaise(waivedPaise),

    actualRepayment: fromPaise(
      actualRepaymentPaise
    ),

    actualReceived: fromPaise(actualReceivedPaise),

    outstandingAmount: fromPaise(outstandingPaise),

    expectedTotalReceipts: fromPaise(
      expectedTotalReceiptsPaise
    ),

    netCashPosition: fromPaise(
      netCashPositionPaise
    ),

    finalProfitLoss: isClosed
      ? fromPaise(netCashPositionPaise)
      : null,

    projectedProfitLoss: fromPaise(
      projectedProfitLossPaise
    ),

    isSettled,
    isClosed,

    settlementDate: settlement?.closed_at ?? null,

    settlementReason: settlement?.reason ?? "",
  };
}

module.exports = {
  getLoanFinancials,
};