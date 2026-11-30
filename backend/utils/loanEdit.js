const {
  toPaise,
  fromPaise,
  safeAdd,
  safeMultiply,
} = require("./money");

const {
  validateLoanDuration,
  validateLoanDate,
} = require("./loanCreation");

const { getLoanSyncFields } = require("./loanFieldSync");

const validateLoanEdit = (loan, updates) => {
  if (!loan || loan.transaction_type !== "loan") {
    throw new Error("Invalid loan transaction.");
  }

  if (loan.loan_settlement) {
    throw new Error("Settled loans cannot be edited.");
  }

  if (loan.status === "paid") {
    throw new Error("Completed loans cannot be edited.");
  }

  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    throw new Error("Invalid loan update.");
  }

  // Validate existing financial records before editing
  getLoanSyncFields(loan);

  const hasField = (field) =>
    Object.prototype.hasOwnProperty.call(updates, field);

  const principal = hasField("principal_amount")
    ? updates.principal_amount
    : loan.principal_amount;

  const duration = hasField("loan_duration")
    ? updates.loan_duration
    : loan.loan_duration;

  let emiAmount = hasField("emi_amount")
    ? updates.emi_amount
    : loan.emi_amount;

  const interestType = hasField("interest_type")
    ? updates.interest_type
    : loan.interest_type;

  // ================= MONETARY VALIDATION =================

  if (toPaise(principal) <= 0) {
    throw new Error("Principal amount must be greater than zero.");
  }

  if (toPaise(emiAmount) <= 0) {
    throw new Error("EMI amount must be greater than zero.");
  }

  validateLoanDuration(duration);

  if (!["flat", "percentage"].includes(interestType)) {
  throw new Error("Invalid interest type.");
}

  // ================= DATE VALIDATION =================

  const originalStartDate = new Date(loan.start_date)
    .toISOString()
    .slice(0, 10);

  const originalDueDate = new Date(loan.due_date)
    .toISOString()
    .slice(0, 10);

  const startDate = hasField("start_date")
    ? updates.start_date
    : originalStartDate;

  const dueDate = hasField("due_date")
    ? updates.due_date
    : originalDueDate;

  validateLoanDate(startDate);
  validateLoanDate(dueDate);

  if (dueDate <= startDate) {
    throw new Error("Due date must be after the start date.");
  }

  // ================= PAYMENT HISTORY PROTECTION =================

  if (loan.completed_emi > 0) {
    const financialDetailsChanged =
      principal !== loan.principal_amount ||
      duration !== loan.loan_duration ||
      emiAmount !== loan.emi_amount ||
      interestType !== loan.interest_type ||
      startDate !== originalStartDate;

    if (financialDetailsChanged) {
      throw new Error(
        "Financial loan details cannot be changed after EMI payments."
      );
    }
  }

  // ================= EMI RECALCULATION =================

if (loan.completed_emi === 0) {
  const financialTermsChanged =
    principal !== loan.principal_amount ||
    duration !== loan.loan_duration;

  if (financialTermsChanged) {
    const contractualPaise = safeAdd(
      toPaise(principal),
      toPaise(loan.base_interest)
    );

    // Preserve existing whole-rupee EMI rounding
    const calculatedEmi = Math.ceil(
      contractualPaise / (duration * 100)
    );

    const calculatedEmiPaise = toPaise(calculatedEmi);

    // Protect against scheduled repayment overflow
    safeMultiply(calculatedEmiPaise, duration);

    if (
      hasField("emi_amount") &&
      toPaise(updates.emi_amount) !== calculatedEmiPaise
    ) {
      throw new Error(
        "EMI amount does not match the recalculated loan repayment."
      );
    }

    emiAmount = fromPaise(calculatedEmiPaise);
  } else if (emiAmount !== loan.emi_amount) {
    throw new Error(
      "EMI amount cannot be changed independently of loan financial terms."
    );
  }
}

  // ================= REMAINING EMI CALCULATION =================

  const remainingEmis = duration - loan.completed_emi;

  if (remainingEmis <= 0) {
    throw new Error("Invalid remaining EMI count.");
  }

  const updatedFields = {
    principal_amount: principal,
    loan_duration: duration,
    emi_amount: emiAmount,
    interest_type: interestType,
    start_date: new Date(`${startDate}T00:00:00.000Z`),
    due_date: new Date(`${dueDate}T00:00:00.000Z`),
    remaining_emi: remainingEmis,
  };

  // ================= FINAL FINANCIAL VALIDATION =================

  const synchronizedFields = getLoanSyncFields({
    ...loan,
    ...updatedFields,
  });

  return {
    ...updatedFields,
    ...synchronizedFields,
  };
};

module.exports = {
  validateLoanEdit,
};