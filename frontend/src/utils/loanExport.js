import { getLoanFinancials } from "./loanFinancials";
import { getLoanSummary } from "./loanSummary";

// ================= EXPORT DATE =================

export const formatExportDate = (value) => {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Invalid date";
  }

  return date.toLocaleDateString("en-GB");
};

// ================= SAFE CSV CELL =================

export const escapeCSVCell = (value) => {
  if (value === null || value === undefined) {
    return '""';
  }

  let text = String(value);

  // Prevent spreadsheet formula injection
  // Preserve genuine numeric values, including losses
  if (
    typeof value !== "number" &&
    /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text)
  ) {
    text = "'" + text;
  }

  return `"${text.replace(/"/g, '""')}"`;
};

export const createCSV = (rows) =>
  rows
    .map((row) => row.map(escapeCSVCell).join(","))
    .join("\r\n");

// ================= LOAN EXPORT RECORD =================

export const getLoanExportRecord = (loan) => {
  const financials = getLoanFinancials(loan);

  return {
    transactionId: String(loan._id || ""),
    personName: loan.person_name || "",
    status: financials.isSettled
      ? "Settled"
      : financials.isClosed
        ? "Completed"
        : loan.status,

    startDate: formatExportDate(loan.start_date),

    dueDate: financials.isClosed
      ? ""
      : formatExportDate(loan.due_date),

    principal: financials.principal,
    interest: financials.baseInterest,

    contractualRepayment:
      financials.contractualRepayment,

    scheduledRepayment:
      financials.scheduledRepayment,

    duration: financials.duration,
    emiAmount: financials.emiAmount,

    completedEmis: financials.completedEmis,
    remainingEmis: financials.remainingEmis,
    cancelledEmis: financials.cancelledEmis,

    emiPaidAmount: financials.emiPaidAmount,
    penaltyPaidAmount: financials.penaltyPaidAmount,
    settlementAmount: financials.settlementAmount,
    waivedAmount: financials.waivedAmount,

    actualRepayment: financials.actualRepayment,
    actualReceived: financials.actualReceived,
    outstandingAmount: financials.outstandingAmount,

    netCashPosition: financials.netCashPosition,
    finalProfitLoss: financials.finalProfitLoss,
    projectedProfitLoss: financials.projectedProfitLoss,

    settlementDate: formatExportDate(
      financials.settlementDate
    ),

    settlementReason: financials.settlementReason,

    isSettled: financials.isSettled,
    isClosed: financials.isClosed,

    history: [...loan.emi_history]
      .sort((a, b) => a.month_number - b.month_number)
      .map((emi) => ({
        monthNumber: emi.month_number,
        amount: emi.amount,
        penaltyAmount: emi.penalty_amount ?? 0,
        paidDate: formatExportDate(emi.paid_date),
        status: emi.status || "",
        lateDays: emi.late_days ?? 0,
      })),
  };
};

// ================= COMPLETE LOAN REPORT =================

export const getLoanExportData = (transactions) => {
  if (!Array.isArray(transactions)) {
    throw new Error("Invalid export data.");
  }

  const summary = getLoanSummary(transactions);

  // Never generate misleading financial reports
  if (!summary.isComplete) {
    throw new Error(
      `Loan export unavailable: ${summary.invalidLoanCount} invalid loan record(s).`
    );
  }

  const records = transactions
    .filter((tx) => tx.transaction_type === "loan")
    .map(getLoanExportRecord);

  return {
    summary,
    records,
  };
};