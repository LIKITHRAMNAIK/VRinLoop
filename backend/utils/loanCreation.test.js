
const assert = require("node:assert/strict");

const {
  MAX_LOAN_DURATION,
  validateLoanDuration,
  validateLoanCreation,
  addMonthsClamped,
} = require("./loanCreation");

const MAX_MONEY = 100_000_000_000;

// ================= BASE VALID LOAN =================

const baseLoan = {
  transaction_type: "loan",
  type: "outgoing",
  loan_mode: "new",

  principal_amount: 100000,
  base_interest: 20000,
  emi_amount: 10000,

  loan_duration: 12,
  already_paid_months: 0,

  start_date: "2026-01-01",
  due_date: "2026-02-01",
};

const existingLoan = {
  ...baseLoan,
  loan_mode: "existing",
  already_paid_months: 5,
  start_date: "2026-02-28",
  last_paid_date: "2026-06-28",
  due_date: "2026-07-28",
};

// ================= TEST RUNNER =================

const validTests = [];
const invalidTests = [];

const addValid = (name, changes = {}) => {
  validTests.push({
    name,
    data: { ...baseLoan, ...changes },
  });
};

const addInvalid = (name, changes = {}) => {
  invalidTests.push({
    name,
    data: { ...baseLoan, ...changes },
  });
};

// ================= VALID LOAN TESTS =================

addValid("New loan");

addValid("Existing partially paid loan", {
  ...existingLoan,
});

addValid("Fully paid existing loan", {
  ...existingLoan,
  already_paid_months: 12,
});

addValid("Existing loan without payments", {
  loan_mode: "existing",
});

addValid("Minimum duration", {
  loan_duration: 1,
});

addValid("Maximum duration", {
  loan_duration: MAX_LOAN_DURATION,
});

addValid("Maximum historical EMI count", {
  ...existingLoan,
  loan_duration: 600,
  already_paid_months: 600,
});

addValid("Zero-interest loan", {
  base_interest: 0,
});

addValid("Decimal monetary amounts", {
  principal_amount: 100000.25,
  base_interest: 1250.75,
  emi_amount: 8437.58,
});

addValid("Rounded EMI amount", {
  loan_duration: 7,
  emi_amount: 14285.71,
});

addValid("Maximum supported monetary amount", {
  principal_amount: MAX_MONEY,
  base_interest: 0,
  emi_amount: 0.01,
  loan_duration: 1,
});

addValid("Missing optional paid count", {
  already_paid_months: undefined,
});

// ================= INVALID LOAN TESTS =================

addInvalid("Zero principal", {
  principal_amount: 0,
});

addInvalid("Negative principal", {
  principal_amount: -100,
});

addInvalid("String principal", {
  principal_amount: "100000",
});

addInvalid("Null principal", {
  principal_amount: null,
});

addInvalid("Excess principal precision", {
  principal_amount: 100.123,
});

addInvalid("Principal above limit", {
  principal_amount: MAX_MONEY + 0.01,
});

addInvalid("Negative interest", {
  base_interest: -100,
});

addInvalid("String interest", {
  base_interest: "20000",
});

addInvalid("Null interest", {
  base_interest: null,
});

addInvalid("Excess interest precision", {
  base_interest: 100.123,
});

addInvalid("Interest above limit", {
  base_interest: MAX_MONEY + 0.01,
});

addInvalid("Zero EMI", {
  emi_amount: 0,
});

addInvalid("Negative EMI", {
  emi_amount: -100,
});

addInvalid("String EMI", {
  emi_amount: "10000",
});

addInvalid("Null EMI", {
  emi_amount: null,
});

addInvalid("Excess EMI precision", {
  emi_amount: 100.123,
});

addInvalid("EMI above limit", {
  emi_amount: MAX_MONEY + 0.01,
});

addInvalid("Zero duration", {
  loan_duration: 0,
});

addInvalid("Negative duration", {
  loan_duration: -1,
});

addInvalid("Fractional duration", {
  loan_duration: 12.5,
});

addInvalid("Duration above 600", {
  loan_duration: 601,
});

addInvalid("Extremely large duration", {
  loan_duration: Number.MAX_SAFE_INTEGER,
});

addInvalid("String duration", {
  loan_duration: "12",
});

addInvalid("Null duration", {
  loan_duration: null,
});

addInvalid("Missing duration", {
  loan_duration: undefined,
});

addInvalid("Negative paid months", {
  loan_mode: "existing",
  already_paid_months: -1,
});

addInvalid("Fractional paid months", {
  loan_mode: "existing",
  already_paid_months: 1.5,
});

addInvalid("Paid months above duration", {
  loan_mode: "existing",
  already_paid_months: 13,
});

addInvalid("Extremely large paid months", {
  loan_mode: "existing",
  already_paid_months: Number.MAX_SAFE_INTEGER,
});

addInvalid("String paid months", {
  loan_mode: "existing",
  already_paid_months: "5",
});

addInvalid("Null paid months", {
  loan_mode: "existing",
  already_paid_months: null,
});

addInvalid("New loan with previous payments", {
  already_paid_months: 1,
});

addInvalid("Invalid loan mode", {
  loan_mode: "unknown",
});

addInvalid("Missing loan mode", {
  loan_mode: undefined,
});

addInvalid("Incoming loan direction", {
  type: "incoming",
});

addInvalid("Non-loan transaction", {
  transaction_type: "normal",
});

addInvalid("Invalid start date", {
  start_date: "2026-02-30",
});

addInvalid("Missing start date", {
  start_date: undefined,
});

addInvalid("Invalid due date", {
  ...existingLoan,
  due_date: "2026-08-28",
});

addInvalid("Empty due date", {
  due_date: "",
});

addInvalid("Missing historical payment date", {
  ...existingLoan,
  last_paid_date: undefined,
});

addInvalid("Contractual repayment overflow", {
  principal_amount: MAX_MONEY,
  base_interest: 0.01,
});

addInvalid("Scheduled repayment overflow", {
  principal_amount: 100,
  base_interest: 0,
  emi_amount: MAX_MONEY,
  loan_duration: 2,
});

// ================= EXECUTE TESTS =================

const runTests = (tests, shouldPass) => {
  const results = [];

  for (const test of tests) {
    let accepted = true;
    let message = "";

    try {
      validateLoanCreation(test.data);
    } catch (error) {
      accepted = false;
      message = error.message;
    }

    const passed = shouldPass
      ? accepted
      : !accepted;

    results.push({
      test: test.name,
      expected: shouldPass ? "Accept" : "Reject",
      actual: accepted ? "Accepted" : "Rejected",
      passed,
      message,
    });
  }

  console.table(
    results.map(({ test, expected, actual, passed }) => ({
      test,
      expected,
      actual,
      passed,
    }))
  );

  const failed = results.filter(
    (result) => !result.passed
  ).length;

  return {
    total: results.length,
    passed: results.length - failed,
    failed,
  };
};

// ================= VALIDATION =================

console.log("\n===== VALID LOAN CREATION TESTS =====");

const validSummary = runTests(validTests, true);

console.table(validSummary);

console.log("\n===== INVALID LOAN CREATION TESTS =====");

const invalidSummary = runTests(invalidTests, false);

console.table(invalidSummary);

// ================= DURATION BOUNDARY TESTS =================

console.log("\n===== DURATION BOUNDARY TESTS =====");

const durationTests = [
  [1, true],
  [600, true],
  [0, false],
  [601, false],
  [12.5, false],
  ["12", false],
  [null, false],
];

for (const [duration, expected] of durationTests) {
  let accepted = true;

  try {
    validateLoanDuration(duration);
  } catch {
    accepted = false;
  }

  assert.equal(accepted, expected);

  console.log(
    "PASS:",
    duration,
    accepted ? "Accepted" : "Rejected"
  );
}

// ================= CALENDAR TESTS =================

console.log("\n===== CALENDAR MONTH TESTS =====");

const calendarTests = [
  ["2026-01-31", 1, "2026-02-28"],
  ["2028-01-31", 1, "2028-02-29"],
  ["2026-03-31", -1, "2026-02-28"],
  ["2028-02-29", 1, "2028-03-29"],
  ["2026-01-31", 2, "2026-03-31"],
];

for (const [date, months, expected] of calendarTests) {
  const actual = addMonthsClamped(
    new Date(`${date}T00:00:00.000Z`),
    months
  ).toISOString().slice(0, 10);

  assert.equal(actual, expected);

  console.log("PASS:", date, "=>", actual);
}

// ================= FINAL SUMMARY =================

const total =
  validSummary.total +
  invalidSummary.total;

const passed =
  validSummary.passed +
  invalidSummary.passed;

const failed =
  validSummary.failed +
  invalidSummary.failed;

console.log("\n===== FINAL LOAN CREATION TEST SUMMARY =====");

console.table({
  validTests: validSummary.total,
  validPassed: validSummary.passed,
  invalidTests: invalidSummary.total,
  invalidPassed: invalidSummary.passed,
  totalTests: total,
  passed,
  failed,
  allPassed: failed === 0,
});

if (failed > 0) {
  process.exitCode = 1;
}
