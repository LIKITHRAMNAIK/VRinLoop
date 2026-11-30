import { getLoanFinancials } from "./loanFinancials";
import * as frontendMoney from "./money";

const backendMoney = require("../../../backend/utils/money");

const {
  getLoanFinancials: backendFinancials
} = require("../../../backend/utils/loanFinancials");

const {
  calculateLoanSettlement
} = require("../../../backend/utils/loanSettlement");

const baseLoan = {
  transaction_type: "loan",
  type: "outgoing",
  status: "pending",
  principal_amount: 100000,
  base_interest: 20000,
  loan_duration: 12,
  emi_amount: 10000,
  completed_emi: 5,
  remaining_emi: 7,
  emi_history: Array.from({ length: 5 }, (_, i) => ({
    month_number: i + 1,
    amount: 10000,
    penalty_amount: 0
  }))
};

const clone = () => JSON.parse(JSON.stringify(baseLoan));

function verifyParity(loan) {
  const before = JSON.stringify(loan);
  const frontend = getLoanFinancials(loan);
  const backend = backendFinancials(loan);

  expect(frontend).toEqual(backend);
  expect(JSON.stringify(loan)).toBe(before);

  return frontend;
}

function settledLoan(amount, penalty = 0) {
  const loan = clone();

  loan.emi_history[4].penalty_amount = penalty;

  const settlement = calculateLoanSettlement(loan, amount);

  return {
    ...loan,
    status: "paid",
    remaining_emi: 0,
    loan_settlement: {
      ...settlement,
      closed_at: "2026-11-29T00:00:00.000Z",
      reason: "Parity test"
    }
  };
}

describe("Monetary parity", () => {
  test("Identical monetary limits", () => {
    expect(frontendMoney.MAX_MONEY_RUPEES)
      .toBe(backendMoney.MAX_MONEY_RUPEES);

    expect(frontendMoney.MAX_MONEY_PAISE)
      .toBe(backendMoney.MAX_MONEY_PAISE);
  });

  test.each([
    0,
    0.01,
    0.29,
    999.99,
    60000.25,
    100000,
    99999999999.99,
    100000000000
  ])("Monetary conversion: %s", amount => {
    expect(frontendMoney.toPaise(amount))
      .toBe(backendMoney.toPaise(amount));

    expect(frontendMoney.fromPaise(
      frontendMoney.toPaise(amount)
    )).toBe(amount);
  });

  test.each([
    -100,
    null,
    undefined,
    "100",
    NaN,
    Infinity,
    100.123,
    100000000000.01
  ])("Reject invalid amount: %s", amount => {
    expect(() => frontendMoney.toPaise(amount)).toThrow();
    expect(() => backendMoney.toPaise(amount)).toThrow();
  });

  test("Addition parity", () => {
    expect(frontendMoney.safeAdd(1000000, 250025))
      .toBe(backendMoney.safeAdd(1000000, 250025));
  });

  test("Negative cash position parity", () => {
    expect(frontendMoney.safeAdd(5000000, -10000000))
      .toBe(backendMoney.safeAdd(5000000, -10000000));
  });

  test("Multiplication parity", () => {
    expect(frontendMoney.safeMultiply(240025, 7))
      .toBe(backendMoney.safeMultiply(240025, 7));
  });

  test("Addition overflow protection", () => {
    const max = frontendMoney.MAX_MONEY_PAISE;

    expect(() => frontendMoney.safeAdd(max, 1)).toThrow();
    expect(() => backendMoney.safeAdd(max, 1)).toThrow();
  });

  test("Multiplication overflow protection", () => {
    const max = frontendMoney.MAX_MONEY_PAISE;

    expect(() => frontendMoney.safeMultiply(max, 2)).toThrow();
    expect(() => backendMoney.safeMultiply(max, 2)).toThrow();
  });
});

describe("Financial parity", () => {
  test("Active loan", () => {
    const f = verifyParity(clone());

    expect(f.actualReceived).toBe(50000);
    expect(f.outstandingAmount).toBe(70000);
  });

  test("New loan", () => {
    const loan = clone();

    loan.completed_emi = 0;
    loan.remaining_emi = 12;
    loan.emi_history = [];

    const f = verifyParity(loan);

    expect(f.actualReceived).toBe(0);
    expect(f.outstandingAmount).toBe(120000);
  });

  test("Overdue loan", () => {
    const loan = clone();
    loan.status = "overdue";

    expect(verifyParity(loan).isClosed).toBe(false);
  });

  test("Regular completed loan", () => {
    const loan = clone();

    loan.status = "paid";
    loan.completed_emi = 12;
    loan.remaining_emi = 0;

    loan.emi_history = Array.from({ length: 12 }, (_, i) => ({
      month_number: i + 1,
      amount: 10000
    }));

    const f = verifyParity(loan);

    expect(f.actualReceived).toBe(120000);
    expect(f.finalProfitLoss).toBe(20000);
    expect(f.isSettled).toBe(false);
  });

  test.each([
    [60000, 110000, 10000],
    [0, 50000, -50000],
    [70000, 120000, 20000],
    [60000.25, 110000.25, 10000.25],
    [50000, 100000, 0]
  ])("Settlement parity: %s", (amount, received, profit) => {
    const f = verifyParity(settledLoan(amount));

    expect(f.actualReceived).toBe(received);
    expect(f.finalProfitLoss).toBe(profit);
    expect(f.outstandingAmount).toBe(0);
    expect(f.completedEmis).toBe(5);
    expect(f.cancelledEmis).toBe(7);
  });

  test("Settlement with penalty", () => {
    const f = verifyParity(settledLoan(60000, 500));

    expect(f.actualReceived).toBe(110500);
    expect(f.finalProfitLoss).toBe(10500);
  });

  test("Historical EMI amount", () => {
    const loan = clone();

    loan.emi_history[0].amount = 9500;

    expect(verifyParity(loan).emiPaidAmount).toBe(49500);
  });

  test("Missing optional penalty", () => {
    const loan = clone();

    delete loan.emi_history[0].penalty_amount;

    expect(verifyParity(loan).penaltyPaidAmount).toBe(0);
  });

  test("Rounded EMI schedule", () => {
    const loan = clone();

    loan.principal_amount = 10000;
    loan.base_interest = 2000;
    loan.loan_duration = 7;
    loan.emi_amount = 1715;
    loan.completed_emi = 0;
    loan.remaining_emi = 7;
    loan.emi_history = [];

    const f = verifyParity(loan);

    expect(f.contractualRepayment).toBe(12000);
    expect(f.scheduledRepayment).toBe(12005);
  });
});

describe("Invalid record parity", () => {
  test.each([
    ["Invalid direction", loan => {
      loan.type = "incoming";
    }],
    ["Negative principal", loan => {
      loan.principal_amount = -100;
    }],
    ["Invalid EMI count", loan => {
      loan.remaining_emi = 6;
    }],
    ["Duplicate EMI history", loan => {
      loan.emi_history[1].month_number = 1;
    }],
    ["Missing EMI history", loan => {
      delete loan.emi_history;
    }],
    ["Invalid precision", loan => {
      loan.emi_amount = 10000.123;
    }],
    ["Invalid paid status", loan => {
      loan.status = "paid";
    }],
    ["Excessive principal", loan => {
      loan.principal_amount = 100000000001;
    }]
  ])("%s", (name, mutate) => {
    const loan = clone();

    mutate(loan);

    expect(() => getLoanFinancials(loan)).toThrow();
    expect(() => backendFinancials(loan)).toThrow();
  });

  test("Inconsistent settlement", () => {
    const loan = settledLoan(60000);

    loan.loan_settlement.waived_amount = 5000;

    expect(() => getLoanFinancials(loan)).toThrow();
    expect(() => backendFinancials(loan)).toThrow();
  });
});
test("Full settlement has no waived amount", () => {
  const f = verifyParity(settledLoan(70000));

  expect(f.waivedAmount).toBe(0);
});

test("Backend monetary round-trip conversion", () => {
  const amounts = [
    0,
    0.01,
    0.29,
    999.99,
    60000.25,
    100000,
    99999999999.99,
    100000000000
  ];

  amounts.forEach(amount => {
    expect(
      backendMoney.fromPaise(
        backendMoney.toPaise(amount)
      )
    ).toBe(amount);
  });
});
