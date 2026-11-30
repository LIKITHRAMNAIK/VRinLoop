const assert = require("node:assert/strict");
const { validateLoanEdit } = require("./loanEdit");

const newLoan = {
  transaction_type: "loan",
  type: "outgoing",
  status: "pending",
  principal_amount: 100000,
  base_interest: 20000,
  loan_duration: 12,
  emi_amount: 10000,
  interest_type: "flat",
  completed_emi: 0,
  remaining_emi: 12,
  start_date: "2026-11-29",
  due_date: "2026-12-29",
  emi_history: [],
};

const partialLoan = {
  ...newLoan,
  completed_emi: 5,
  remaining_emi: 7,
  emi_history: Array.from({ length: 5 }, (_, i) => ({
    month_number: i + 1,
    amount: 10000,
    penalty_amount: 0,
    paid_date: "2026-11-29",
  })),
};

const completedLoan = {
  ...newLoan,
  status: "paid",
  completed_emi: 12,
  remaining_emi: 0,
  emi_history: Array.from({ length: 12 }, (_, i) => ({
    month_number: i + 1,
    amount: 10000,
    penalty_amount: 0,
    paid_date: "2026-11-29",
  })),
};

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    passed++;
    console.log("PASS:", name);
  } catch (error) {
    failed++;
    console.error("FAIL:", name, error.message);
  }
}

// ================= VALID EDITS =================

test("Unchanged loan remains financially correct", () => {
  const result = validateLoanEdit(newLoan, {});

  assert.equal(result.remaining_balance, 120000);
  assert.equal(result.total_paid_amount, 0);
});

test("Unpaid loan duration update", () => {
  const result = validateLoanEdit(newLoan, {
    loan_duration: 18,
  });

  assert.equal(result.remaining_emi, 18);
  assert.equal(result.emi_amount, 6667);
  assert.equal(result.remaining_balance, 120006);
});

test("Independent EMI update blocked", () => {
  assert.throws(() =>
    validateLoanEdit(newLoan, {
      emi_amount: 8000,
    })
  );
});

test("Unpaid loan principal update", () => {
  const result = validateLoanEdit(newLoan, {
    principal_amount: 90000,
  });

  assert.equal(result.principal_amount, 90000);
  assert.equal(result.emi_amount, 9167);
  assert.equal(result.remaining_balance, 110004);
});

test("Percentage interest supported", () => {
  const result = validateLoanEdit(newLoan, {
    interest_type: "percentage",
  });

  assert.equal(result.interest_type, "percentage");
});

test("Partial loan due date update", () => {
  const result = validateLoanEdit(partialLoan, {
    due_date: "2027-01-29",
  });

  assert.equal(result.total_paid_amount, 50000);
  assert.equal(result.remaining_balance, 70000);
  assert.equal(result.remaining_emi, 7);
});

test("Unchanged partial loan details accepted", () => {
  const result = validateLoanEdit(partialLoan, {
    principal_amount: 100000,
    loan_duration: 12,
    emi_amount: 10000,
    interest_type: "flat",
    start_date: "2026-11-29",
  });

  assert.equal(result.total_paid_amount, 50000);
});

test("Maximum duration accepted", () => {
  const result = validateLoanEdit(newLoan, {
    loan_duration: 600,
  });

  assert.equal(result.remaining_emi, 600);
  assert.equal(result.emi_amount, 200);
  assert.equal(result.remaining_balance, 120000);
});

// ================= INVALID EDITS =================

const invalidCases = [
  ["Zero principal", { principal_amount: 0 }],
  ["Negative principal", { principal_amount: -100 }],
  ["String principal", { principal_amount: "100000" }],
  ["Null principal", { principal_amount: null }],
  ["Invalid precision", { principal_amount: 100.123 }],
  ["Zero EMI", { emi_amount: 0 }],
  ["Negative EMI", { emi_amount: -100 }],
  ["Invalid EMI precision", { emi_amount: 100.123 }],
  ["Zero duration", { loan_duration: 0 }],
  ["Fractional duration", { loan_duration: 12.5 }],
  ["Excessive duration", { loan_duration: 601 }],
  ["Invalid interest type", { interest_type: "reducing" }],
  ["Invalid start date", { start_date: "2026-02-30" }],
  ["Invalid due date", { due_date: "2026-13-01" }],
  ["Due before start", { due_date: "2026-11-01" }],
];

for (const [name, updates] of invalidCases) {
  test(name, () => {
    assert.throws(() => validateLoanEdit(newLoan, updates));
  });
}

// ================= HISTORY PROTECTION =================

const protectedChanges = [
  ["Principal", { principal_amount: 90000 }],
  ["Duration", { loan_duration: 18 }],
  ["EMI", { emi_amount: 8000 }],
  ["Interest type", { interest_type: "percentage" }],
  ["Start date", { start_date: "2026-11-28" }],
];

for (const [name, updates] of protectedChanges) {
  test(`Partial loan ${name} change blocked`, () => {
    assert.throws(() => validateLoanEdit(partialLoan, updates));
  });
}

test("Completed loan editing blocked", () => {
  assert.throws(() =>
    validateLoanEdit(completedLoan, {
      due_date: "2027-01-29",
    })
  );
});

test("Settled loan editing blocked", () => {
  assert.throws(() =>
    validateLoanEdit(
      { ...completedLoan, loan_settlement: {} },
      {}
    )
  );
});

test("Original loan and history remain unchanged", () => {
  const before = JSON.stringify(partialLoan);

  validateLoanEdit(partialLoan, {
    due_date: "2027-01-29",
  });

  assert.equal(JSON.stringify(partialLoan), before);
});

// ================= EMI RECALCULATION =================

test("Correct supplied EMI accepted", () => {
  const result = validateLoanEdit(newLoan, {
    principal_amount: 90000,
    emi_amount: 9167,
  });

  assert.equal(result.emi_amount, 9167);
});

test("Conflicting supplied EMI rejected", () => {
  assert.throws(() =>
    validateLoanEdit(newLoan, {
      principal_amount: 90000,
      emi_amount: 10000,
    })
  );
});

test("Date-only edit preserves existing EMI", () => {
  const result = validateLoanEdit(newLoan, {
    due_date: "2027-01-29",
  });

  assert.equal(result.emi_amount, 10000);
  assert.equal(result.remaining_balance, 120000);
});

test("Principal and duration changed together", () => {
  const result = validateLoanEdit(newLoan, {
    principal_amount: 80000,
    loan_duration: 10,
  });

  assert.equal(result.emi_amount, 10000);
  assert.equal(result.remaining_emi, 10);
  assert.equal(result.remaining_balance, 100000);
});

test("Decimal principal preserves rounding policy", () => {
  const result = validateLoanEdit(newLoan, {
    principal_amount: 100000.25,
  });

  assert.equal(result.emi_amount, 10001);
  assert.equal(result.remaining_balance, 120012);
});

// ================= FINAL TEST SUMMARY =================

console.log("\n===== LOAN EDIT VALIDATION =====");
console.log("Passed:", passed);
console.log("Failed:", failed);
console.log("Total:", passed + failed);

if (failed > 0) {
  process.exitCode = 1;
}