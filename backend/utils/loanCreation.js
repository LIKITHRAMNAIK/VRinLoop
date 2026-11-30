
const {
  toPaise,
  safeAdd,
  safeMultiply,
} = require("./money");

const MAX_LOAN_DURATION = 600;

// ================= LOAN DURATION =================

const validateLoanDuration = (duration) => {
  if (
    !Number.isSafeInteger(duration) ||
    duration < 1 ||
    duration > MAX_LOAN_DURATION
  ) {
    throw new Error(
      `Loan duration must be between 1 and ${MAX_LOAN_DURATION} months`
    );
  }

  return duration;
};

// ================= DATE VALIDATION =================

const validateLoanDate = (value, fieldName) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error(
      `Invalid ${fieldName}: expected YYYY-MM-DD`
    );
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    date.getUTCFullYear() < 1
  ) {
    throw new Error(`Invalid ${fieldName}`);
  }

  return date;
};

// ================= CLAMPED MONTH CALCULATION =================

const addMonthsClamped = (date, months) => {
  if (
    !(date instanceof Date) ||
    !Number.isFinite(date.getTime()) ||
    !Number.isSafeInteger(months)
  ) {
    throw new Error("Invalid calendar month calculation");
  }

  const targetMonthIndex = date.getUTCMonth() + months;

  const targetYear =
    date.getUTCFullYear() +
    Math.floor(targetMonthIndex / 12);

  const targetMonth = targetMonthIndex % 12;

  const isLeapYear =
    targetYear % 400 === 0 ||
    (targetYear % 4 === 0 && targetYear % 100 !== 0);

  const daysInMonth = [
    31,
    isLeapYear ? 29 : 28,
    31, 30, 31, 30,
    31, 31, 30, 31, 30, 31,
  ];

  const day = Math.min(
    date.getUTCDate(),
    daysInMonth[targetMonth]
  );

  const result = new Date(date);

  result.setUTCDate(1);
  result.setUTCFullYear(
    targetYear,
    targetMonth,
    day
  );

  return result;
};

// ================= LOAN CREATION VALIDATION =================

const validateLoanCreation = (data) => {
  if (!data || data.transaction_type !== "loan") {
    throw new Error("Invalid loan transaction");
  }

  if (data.type !== "outgoing") {
    throw new Error("Loan direction must be outgoing");
  }

  if (!["new", "existing"].includes(data.loan_mode)) {
    throw new Error("Invalid loan mode");
  }

  // Monetary validation

  const principalPaise = toPaise(
    data.principal_amount,
    "principal amount"
  );

  const interestPaise = toPaise(
    data.base_interest,
    "base interest"
  );

  const emiPaise = toPaise(
    data.emi_amount,
    "EMI amount"
  );

  if (principalPaise <= 0) {
    throw new Error(
      "Principal amount must be greater than zero"
    );
  }

  if (emiPaise <= 0) {
    throw new Error(
      "EMI amount must be greater than zero"
    );
  }

  // Duration validation

  const duration = validateLoanDuration(
    data.loan_duration
  );

  // Previous EMI validation

  const completedEmis =
    data.already_paid_months === undefined
      ? 0
      : data.already_paid_months;

  if (
    !Number.isSafeInteger(completedEmis) ||
    completedEmis < 0 ||
    completedEmis > duration
  ) {
    throw new Error(
      "Previously paid months must be between zero and loan duration"
    );
  }

  if (
    data.loan_mode === "new" &&
    completedEmis !== 0
  ) {
    throw new Error(
      "A new loan cannot have previously paid EMIs"
    );
  }

  const remainingEmis = duration - completedEmis;

  // Monetary overflow protection

  safeAdd(principalPaise, interestPaise);
  safeMultiply(emiPaise, duration);
  safeMultiply(emiPaise, completedEmis);
  safeMultiply(emiPaise, remainingEmis);

  // Date validation

  const startDate = validateLoanDate(
    data.start_date,
    "loan start date"
  );

  const dueDate = validateLoanDate(
    data.due_date,
    "loan due date"
  );

  if (dueDate <= startDate) {
    throw new Error(
      "Next EMI due date must be after loan start date"
    );
  }

  if (
    data.loan_mode === "existing" &&
    completedEmis > 0
  ) {
    const lastPaidDate = validateLoanDate(
      data.last_paid_date,
      "last paid date"
    );

    if (lastPaidDate < startDate) {
      throw new Error(
        "Last paid date cannot precede loan start date"
      );
    }

    const expectedDueDate = addMonthsClamped(
      lastPaidDate,
      1
    );

    if (
      dueDate.getTime() !== expectedDueDate.getTime()
    ) {
      throw new Error(
        "Next EMI due date must be exactly one calendar month after last paid date"
      );
    }
  }

  return {
    duration,
    completedEmis,
    remainingEmis,
  };
};

module.exports = {
  MAX_LOAN_DURATION,
  validateLoanDuration,
  validateLoanDate,
  addMonthsClamped,
  validateLoanCreation,
};
