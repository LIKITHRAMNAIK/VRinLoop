const assert = require("node:assert/strict");

const {
  getLoanSyncFields,
} = require("./loanFieldSync");

const createLoan = (completed = 0) => ({
  transaction_type: "loan",
  type: "outgoing",
  principal_amount: 100000,
  base_interest: 20000,
  loan_duration: 12,
  emi_amount: 10000,
  completed_emi: completed,
  remaining_emi: 12 - completed,
  status: completed === 12 ? "paid" : "pending",

  emi_history: Array.from(
    { length: completed },
    (_, i) => ({
      month_number: i + 1,
      amount: 10000,
      penalty_amount: 0,
      paid_date: new Date(
        Date.UTC(2026, i, 15)
      ),
    })
  ),
});

const createSettledLoan = (amount) => ({
  ...createLoan(5),

  status: "paid",
  remaining_emi: 0,

  loan_settlement: {
    amount,
    outstanding_before: 70000,
    waived_amount: 70000 - amount,
    cancelled_emis: 7,
    previous_emi_paid: 50000,
    previous_penalty_paid: 0,
    closed_at: new Date("2026-06-15"),
    reason: "",
  },
});

let passed = 0;
let failed = 0;

const test = (name, callback) => {
  try {
    callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error.message);
  }
};

// 1. New loan
test("New loan fields", () => {
  const result = getLoanSyncFields(createLoan());

  assert.equal(result.total_paid_amount, 0);
  assert.equal(result.remaining_balance, 120000);
  assert.equal(result.last_payment_date, null);
  assert.equal(result.paid_date, null);
});

// 2. Partially paid loan
test("Partially paid loan fields", () => {
  const result = getLoanSyncFields(createLoan(5));

  assert.equal(result.total_paid_amount, 50000);
  assert.equal(result.remaining_balance, 70000);
  assert.equal(
    result.last_payment_date.toISOString(),
    "2026-05-15T00:00:00.000Z"
  );
  assert.equal(result.paid_date, null);
});

// 3. Fully paid loan
test("Fully paid loan fields", () => {
  const result = getLoanSyncFields(createLoan(12));

  assert.equal(result.total_paid_amount, 120000);
  assert.equal(result.remaining_balance, 0);
  assert.equal(
    result.paid_date.toISOString(),
    "2026-12-15T00:00:00.000Z"
  );
  assert.deepEqual(
    result.paid_date,
    result.last_payment_date
  );
});

// 4. Custom settlement
test("Custom settlement fields", () => {
  const result = getLoanSyncFields(
    createSettledLoan(60000)
  );

  assert.equal(result.total_paid_amount, 110000);
  assert.equal(result.remaining_balance, 0);
  assert.equal(
    result.paid_date.toISOString(),
    "2026-06-15T00:00:00.000Z"
  );
  assert.deepEqual(
    result.paid_date,
    result.last_payment_date
  );
});

// 5. Zero settlement
test("Zero settlement preserves last payment date", () => {
  const result = getLoanSyncFields(
    createSettledLoan(0)
  );

  assert.equal(result.total_paid_amount, 50000);
  assert.equal(result.remaining_balance, 0);

  assert.equal(
    result.last_payment_date.toISOString(),
    "2026-05-15T00:00:00.000Z"
  );

  assert.equal(
    result.paid_date.toISOString(),
    "2026-06-15T00:00:00.000Z"
  );
});

// 6. Full outstanding settlement
test("Full outstanding settlement", () => {
  const result = getLoanSyncFields(
    createSettledLoan(70000)
  );

  assert.equal(result.total_paid_amount, 120000);
  assert.equal(result.remaining_balance, 0);
});

// 7. Decimal settlement
test("Decimal settlement precision", () => {
  const result = getLoanSyncFields(
    createSettledLoan(60000.25)
  );

  assert.equal(result.total_paid_amount, 110000.25);
  assert.equal(result.remaining_balance, 0);
});

// 8. EMI penalty
test("EMI penalty included in actual receipts", () => {
  const loan = createLoan(5);

  loan.emi_history[4].penalty_amount = 500.25;

  const result = getLoanSyncFields(loan);

  assert.equal(result.total_paid_amount, 50500.25);
  assert.equal(result.remaining_balance, 70000);
});

// 9. Settlement with previous penalty
test("Settlement preserves previous penalties", () => {
  const loan = createSettledLoan(60000);

  loan.emi_history[4].penalty_amount = 500;
  loan.loan_settlement.previous_penalty_paid = 500;

  const result = getLoanSyncFields(loan);

  assert.equal(result.total_paid_amount, 110500);
  assert.equal(result.remaining_balance, 0);
});

// 10. Edited historical payment date
test("Latest chronological payment date", () => {
  const loan = createLoan(12);

  loan.emi_history[0].paid_date =
    new Date("2026-12-20");

  const result = getLoanSyncFields(loan);

  assert.equal(
    result.last_payment_date.toISOString(),
    "2026-12-20T00:00:00.000Z"
  );

  assert.deepEqual(
    result.paid_date,
    result.last_payment_date
  );
});

// 11. Missing payment date
test("Reject missing payment date", () => {
  const loan = createLoan(5);

  delete loan.emi_history[0].paid_date;

  assert.throws(() => getLoanSyncFields(loan));
});

// 12. Invalid payment date
test("Reject invalid payment date", () => {
  const loan = createLoan(5);

  loan.emi_history[0].paid_date = "invalid-date";

  assert.throws(() => getLoanSyncFields(loan));
});

// 13. Non-loan transaction
test("Reject normal transaction", () => {
  const loan = createLoan();

  loan.transaction_type = "normal";

  assert.throws(() => getLoanSyncFields(loan));
});

// 14. Original data protection
test("Utility does not modify original loan", () => {
  const loan = createSettledLoan(60000);

  const before = JSON.stringify(loan);

  getLoanSyncFields(loan);

  assert.equal(JSON.stringify(loan), before);
});

console.log("\n===== TEST SUMMARY =====");
console.log(`Total: ${passed + failed}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
}