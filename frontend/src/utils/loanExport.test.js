import {
  escapeCSVCell,
  createCSV,
  getLoanExportRecord,
  getLoanExportData,
} from "./loanExport";

const activeLoan = {
  _id: "test-loan-1",
  person_name: "Export Test",
  transaction_type: "loan",
  type: "outgoing",
  status: "pending",
  principal_amount: 100000,
  base_interest: 20000,
  loan_duration: 12,
  emi_amount: 10000,
  completed_emi: 5,
  remaining_emi: 7,
  start_date: "2026-01-01",
  due_date: "2026-06-01",
  emi_history: Array.from({ length: 5 }, (_, i) => ({
    month_number: i + 1,
    amount: 10000,
    penalty_amount: 0,
    paid_date: `2026-0${i + 1}-01`,
    status: "paid",
    late_days: 0,
  })),
};

const makeSettledLoan = (amount) => ({
  ...activeLoan,
  status: "paid",
  remaining_emi: 0,
  loan_settlement: {
    amount,
    outstanding_before: 70000,
    waived_amount: 70000 - amount,
    cancelled_emis: 7,
    previous_emi_paid: 50000,
    previous_penalty_paid: 0,
    closed_at: "2026-06-01",
    reason: "Settlement test",
  },
});

// ================= FINANCIAL TESTS =================

describe("Loan export financial accuracy", () => {
  test("Active loan", () => {
    const record = getLoanExportRecord(activeLoan);

    expect(record.duration).toBe(12);
    expect(record.completedEmis).toBe(5);
    expect(record.remainingEmis).toBe(7);
    expect(record.cancelledEmis).toBe(0);
    expect(record.actualReceived).toBe(50000);
    expect(record.outstandingAmount).toBe(70000);
    expect(record.finalProfitLoss).toBeNull();
  });

  test("Custom settlement", () => {
    const record = getLoanExportRecord(
      makeSettledLoan(60000)
    );

    expect(record.status).toBe("Settled");
    expect(record.duration).toBe(12);
    expect(record.completedEmis).toBe(5);
    expect(record.remainingEmis).toBe(0);
    expect(record.cancelledEmis).toBe(7);
    expect(record.settlementAmount).toBe(60000);
    expect(record.waivedAmount).toBe(10000);
    expect(record.actualReceived).toBe(110000);
    expect(record.finalProfitLoss).toBe(10000);
    expect(record.outstandingAmount).toBe(0);
    expect(record.history).toHaveLength(5);
    expect(record.dueDate).toBe("");
    expect(record.settlementReason).toBe(
      "Settlement test"
    );
  });

  test("Zero settlement", () => {
    const record = getLoanExportRecord(
      makeSettledLoan(0)
    );

    expect(record.settlementAmount).toBe(0);
    expect(record.waivedAmount).toBe(70000);
    expect(record.actualReceived).toBe(50000);
    expect(record.finalProfitLoss).toBe(-50000);
  });

  test("Full settlement", () => {
    const record = getLoanExportRecord(
      makeSettledLoan(70000)
    );

    expect(record.waivedAmount).toBe(0);
    expect(record.actualReceived).toBe(120000);
    expect(record.finalProfitLoss).toBe(20000);
    expect(record.cancelledEmis).toBe(7);
  });

  test("Decimal settlement", () => {
    const record = getLoanExportRecord(
      makeSettledLoan(60000.25)
    );

    expect(record.actualReceived).toBe(110000.25);
    expect(record.waivedAmount).toBe(9999.75);
    expect(record.finalProfitLoss).toBe(10000.25);
  });

  test("Penalty receipts included", () => {
    const loan = makeSettledLoan(60000);

    loan.emi_history = loan.emi_history.map(
      (emi, index) => ({
        ...emi,
        penalty_amount: index === 0 ? 500.25 : 0,
      })
    );

    loan.loan_settlement.previous_penalty_paid =
      500.25;

    const record = getLoanExportRecord(loan);

    expect(record.penaltyPaidAmount).toBe(500.25);
    expect(record.actualReceived).toBe(110500.25);
    expect(record.finalProfitLoss).toBe(10500.25);
    expect(record.history[0].penaltyAmount).toBe(
      500.25
    );
  });

  test("Normally completed loan", () => {
    const loan = {
      ...activeLoan,
      status: "paid",
      completed_emi: 12,
      remaining_emi: 0,
      emi_history: Array.from(
        { length: 12 },
        (_, i) => ({
          month_number: i + 1,
          amount: 10000,
          penalty_amount: 0,
          paid_date: `2026-${String(i + 1).padStart(2, "0")}-01`,
          status: "paid",
        })
      ),
    };

    const record = getLoanExportRecord(loan);

    expect(record.status).toBe("Completed");
    expect(record.cancelledEmis).toBe(0);
    expect(record.actualReceived).toBe(120000);
    expect(record.finalProfitLoss).toBe(20000);
    expect(record.history).toHaveLength(12);
  });

  test("Original loan history is not modified", () => {
    const loan = makeSettledLoan(60000);

    const before = JSON.stringify(loan);

    getLoanExportRecord(loan);

    expect(JSON.stringify(loan)).toBe(before);
  });

  test("Combined loan summary", () => {
    const result = getLoanExportData([
      activeLoan,
      {
        ...makeSettledLoan(60000),
        _id: "test-loan-2",
      },
    ]);

    expect(result.records).toHaveLength(2);
    expect(result.summary.activeLoans).toBe(1);
    expect(result.summary.settledLoans).toBe(1);
    expect(result.summary.actualReceived).toBe(
      160000
    );
    expect(result.summary.outstandingAmount).toBe(
      70000
    );
    expect(result.summary.waivedAmount).toBe(10000);
    expect(result.summary.realizedProfitLoss).toBe(
      10000
    );
  });

  test("Invalid loan blocks export", () => {
    expect(() =>
      getLoanExportData([
        {
          ...activeLoan,
          remaining_emi: 99,
        },
      ])
    ).toThrow();
  });

  test("Non-loan transactions excluded", () => {
    const result = getLoanExportData([
      activeLoan,
      { transaction_type: "normal" },
      { transaction_type: "rotation" },
    ]);

    expect(result.records).toHaveLength(1);
  });

  test("Empty loan collection", () => {
    const result = getLoanExportData([]);

    expect(result.records).toHaveLength(0);
    expect(result.summary.actualReceived).toBe(0);
  });
});

// ================= CSV SECURITY TESTS =================

describe("CSV formatting and security", () => {
  test.each([
    "=1+1",
    "+1+1",
    "-1+1",
    "@SUM(A1:A2)",
    "  =1+1",
    "\t=1+1",
    "\r=1+1",
    "\n=1+1",
  ])("Neutralizes formula: %s", (value) => {
    expect(escapeCSVCell(value)).toBe(
      `" '${value}"`.replace('" ', '"')
    );
  });

  test("Escapes quotation marks", () => {
    expect(escapeCSVCell('John "Test"')).toBe(
      '"John ""Test"""'
    );
  });

  test("Preserves commas", () => {
    expect(escapeCSVCell("John, Test")).toBe(
      '"John, Test"'
    );
  });

  test("Preserves negative financial values", () => {
    expect(escapeCSVCell(-50000)).toBe('"-50000"');
  });

  test("Preserves decimal values", () => {
    expect(escapeCSVCell(10000.25)).toBe(
      '"10000.25"'
    );
  });

  test("Preserves zero", () => {
    expect(escapeCSVCell(0)).toBe('"0"');
  });

  test("Handles null", () => {
    expect(escapeCSVCell(null)).toBe('""');
  });

  test("Handles undefined", () => {
    expect(escapeCSVCell(undefined)).toBe('""');
  });

  test("Creates complete CSV rows", () => {
    expect(
      createCSV([
        ["Name", "Amount"],
        ["John, Test", 60000],
      ])
    ).toBe(
      '"Name","Amount"\r\n"John, Test","60000"'
    );
  });
});