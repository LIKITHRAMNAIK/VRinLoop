const { getLoanFinancials } = require("./loanFinancials");

const {
  toPaise,
  fromPaise,
  safeAdd,
} = require("./money");

const getLoanSummary = (transactions) => {
  if (!Array.isArray(transactions)) {
    throw new Error("Invalid transaction collection.");
  }

  const totals = {
    totalLoans: 0,
    activeLoans: 0,
    completedLoans: 0,
    settledLoans: 0,

    totalEmis: 0,
    completedEmis: 0,
    remainingEmis: 0,
    cancelledEmis: 0,

    principal: 0,
    contractualRepayment: 0,
    scheduledRepayment: 0,

    emiPaidAmount: 0,
    penaltyPaidAmount: 0,
    settlementAmount: 0,
    waivedAmount: 0,

    actualRepayment: 0,
    actualReceived: 0,
    outstandingAmount: 0,
    expectedTotalReceipts: 0,

    netCashPosition: 0,
    realizedProfitLoss: 0,
    projectedProfitLoss: 0,
  };

  const invalidLoans = [];

  const moneyFields = [
    "principal",
    "contractualRepayment",
    "scheduledRepayment",
    "emiPaidAmount",
    "penaltyPaidAmount",
    "settlementAmount",
    "waivedAmount",
    "actualRepayment",
    "actualReceived",
    "outstandingAmount",
    "expectedTotalReceipts",
  ];

  const addSignedMoney = (current, amount) => {
    const paise =
      amount < 0
        ? -toPaise(Math.abs(amount))
        : toPaise(amount);

    return safeAdd(current, paise);
  };

  for (const tx of transactions) {
    if (tx.transaction_type !== "loan") {
      continue;
    }

    let financials;

    try {
      financials = getLoanFinancials(tx);
    } catch (error) {
      invalidLoans.push({
        transactionId: String(tx._id || ""),
        message: error.message,
      });

      continue;
    }

    totals.totalLoans += 1;

    if (financials.isSettled) {
      totals.settledLoans += 1;
    } else if (financials.isClosed) {
      totals.completedLoans += 1;
    } else {
      totals.activeLoans += 1;
    }

    totals.totalEmis += financials.duration;
    totals.completedEmis += financials.completedEmis;
    totals.remainingEmis += financials.remainingEmis;
    totals.cancelledEmis += financials.cancelledEmis;

    for (const field of moneyFields) {
      totals[field] = safeAdd(
        totals[field],
        toPaise(financials[field])
      );
    }

    totals.netCashPosition = addSignedMoney(
      totals.netCashPosition,
      financials.netCashPosition
    );

    totals.projectedProfitLoss = addSignedMoney(
      totals.projectedProfitLoss,
      financials.projectedProfitLoss
    );

    if (financials.isClosed) {
      totals.realizedProfitLoss = addSignedMoney(
        totals.realizedProfitLoss,
        financials.finalProfitLoss
      );
    }
  }

  // Convert aggregated paise back into rupees
  for (const field of [
    ...moneyFields,
    "netCashPosition",
    "realizedProfitLoss",
    "projectedProfitLoss",
  ]) {
    totals[field] = fromPaise(totals[field]);
  }

  return {
    ...totals,

    detectedLoans:
      totals.totalLoans + invalidLoans.length,

    closedLoans:
      totals.completedLoans + totals.settledLoans,

    isComplete: invalidLoans.length === 0,

    invalidLoanCount: invalidLoans.length,

    invalidLoans,
  };
};

module.exports = {
  getLoanSummary,
};