const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.ENABLE_TEST_EMAIL = "false";
process.env.ENABLE_CRON = "false";

// Mock email delivery before loading notification service.
const emails = [];
let deliveryError = null;
let deliveryResult = true;

const mailPath = require.resolve("./utils/sendMail");

require.cache[mailPath] = {
  id: mailPath,
  filename: mailPath,
  loaded: true,
  exports: async (email, subject, html) => {
    emails.push({ email, subject, html });

    if (deliveryError) throw deliveryError;

    return deliveryResult;
  }
};

// Block accidental network requests.
global.fetch = async () => {
  throw new Error("Real network requests are prohibited");
};

const service = require("./services/notificationService");
const {
  calculateLoanSettlement
} = require("./utils/loanSettlement");

const {
  getLoanSyncFields
} = require("./utils/loanFieldSync");

const owner = {
  _id: "aaaaaaaaaaaaaaaaaaaaaaaa",
  email: "owner@example.invalid"
};

const other = {
  _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
  email: "other@example.invalid"
};

const date = new Date("2026-12-01T00:00:00.000Z");

const normal = {
  user: owner._id,
  person_name: "<script>TEST</script>",
  transaction_type: "normal",
  type: "incoming",
  status: "pending",
  principal_amount: 10000,
  paid_amount: 4000,
  due_date: date,
  installments: [
    { amount: 2000, date },
    { amount: 2000, date }
  ]
};

const normalCompleted = {
  ...normal,
  status: "paid",
  paid_amount: 10000,
  paid_date: date,
  installments: [
    ...normal.installments,
    { amount: 6000, date }
  ]
};

const extension = {
  old_due_date: date,
  new_due_date: new Date("2026-12-10T00:00:00.000Z"),
  extra_interest: 500,
  interest_paid: false
};

const rotation = {
  ...normal,
  transaction_type: "rotation",
  base_interest: 1000,
  extensions: [extension],
  final_extensions: [extension],
  paid_date: date
};

const loan = {
  user: owner._id,
  person_name: "<script>TEST</script>",
  transaction_type: "loan",
  type: "outgoing",
  status: "pending",
  principal_amount: 10000,
  base_interest: 2000,
  emi_amount: 2000,
  loan_duration: 6,
  completed_emi: 2,
  remaining_emi: 4,
  due_date: date,
  loan_settlement: null,
  emi_history: [
    {
      month_number: 1,
      amount: 2000,
      penalty_amount: 0,
      paid_date: date,
      status: "paid"
    },
    {
      month_number: 2,
      amount: 2000,
      penalty_amount: 100,
      paid_date: date,
      status: "late"
    }
  ]
};

const newLoan = {
  ...loan,
  completed_emi: 0,
  remaining_emi: 6,
  emi_history: []
};

const completedLoan = {
  ...loan,
  status: "paid",
  completed_emi: 6,
  remaining_emi: 0,
  emi_history: [
    ...loan.emi_history,
    ...[3, 4, 5, 6].map(month => ({
      month_number: month,
      amount: 2000,
      penalty_amount: 0,
      paid_date: date,
      status: "paid"
    }))
  ]
};

Object.assign(
  completedLoan,
  getLoanSyncFields(completedLoan)
);

const settledLoan = {
  ...loan,
  status: "paid",
  remaining_emi: 0,
  loan_settlement: {
    ...calculateLoanSettlement(loan, 6000),
    closed_at: date,
    reason: "<script>REASON</script>"
  }
};

Object.assign(
  settledLoan,
  getLoanSyncFields(settledLoan)
);

let passed = 0;

async function check(name, fn) {
  emails.length = 0;
  deliveryError = null;
  deliveryResult = true;

  await fn();

  passed++;
  console.log("PASS " + passed + ": " + name);
}

function verifyEmail(subject, expected = []) {
  assert.equal(emails.length, 1);

  const email = emails[0];

  assert.equal(email.email, owner.email);
  assert.equal(email.subject, subject);

  assert.ok(
    email.html.includes("&lt;script&gt;TEST&lt;/script&gt;")
  );

  assert.ok(!email.html.includes("<script>"));
  assert.ok(!/[^\x00-\x7F]/u.test(email.html));
  assert.ok(!/[^\x00-\x7F]/u.test(email.subject));

  assert.ok(!email.html.includes("NaN"));
  assert.ok(!email.html.includes("undefined"));
  assert.ok(!email.html.includes("Invalid Date"));

  for (const text of expected) {
    assert.ok(
      email.html.includes(text),
      "Missing expected content: " + text
    );
  }
}

const payments = [
  [
    "sendInstallmentPaymentEmail",
    [normal, 2000],
    "Installment Payment Recorded",
    ["Rs. 2,000", "Rs. 4,000", "Rs. 6,000"]
  ],
  [
    "sendNormalCompletedEmail",
    [normalCompleted, 6000],
    "Normal Payment Completed",
    ["Rs. 10,000", "Rs. 6,000", "Fully Paid", "Rs. 0"]
  ],
  [
    "sendRotationCompletedEmail",
    [rotation, 1500, 11500],
    "Rotation Payment Completed",
    ["Rs. 1,500", "Rs. 11,500", "Rs. 500"]
  ],
  [
    "sendRotationExtendedEmail",
    [rotation, extension, 1500, 11500],
    "Rotation Payment Extended",
    ["Rs. 500", "Rs. 1,500", "Rs. 11,500"]
  ],
  [
    "sendLoanCreatedEmail",
    [newLoan, "new"],
    "Loan Creation Confirmation",
    [
      "Entry type: New loan",
      "Principal: Rs. 10,000",
      "Outstanding: Rs. 12,000",
      "Projected profit/loss: Rs. 2,000"
    ]
  ],
  [
    "sendLoanEmiPaymentEmail",
    [loan, 1, 2000, 100],
    "EMI Payment Recorded",
    [
      "Total received this time: Rs. 2,100",
      "Actual received: Rs. 4,100",
      "Outstanding: Rs. 8,000",
      "Remaining EMIs: 4"
    ]
  ],
  [
    "sendLoanCompletedEmail",
    [completedLoan],
    "Loan Completion Confirmation",
    [
      "Actual received: Rs. 12,100",
      "Final profit/loss: Rs. 2,100",
      "Outstanding: Rs. 0",
      "No further EMIs are pending."
    ]
  ],
  [
    "sendLoanSettlementEmail",
    [settledLoan],
    "Loan Settlement Confirmation",
    [
      "Settlement received: Rs. 6,000",
      "Waived amount (not received): Rs. 2,000",
      "Actual received: Rs. 10,100",
      "Final profit/loss: Rs. 100",
      "Cancelled EMIs: 4",
      "Outstanding: Rs. 0",
      "&lt;script&gt;REASON&lt;/script&gt;"
    ]
  ]
];

const reminders = [
  ["sendDueTodayEmail", "Payments Due Today"],
  ["sendDueTomorrowEmail", "Payments Due Tomorrow"],
  ["sendOverdueEmail", "Overdue Payments Reminder"],
  ["sendWeeklyUpcomingEmail", "Upcoming Payments This Week"]
];

async function main() {
  console.log("Database connection: NOT REQUIRED");
  console.log("Real email delivery: MOCKED");

  // Eight payment notification content tests.
  for (const [fn, args, subject, expected] of payments) {
    await check(fn + " content and recipient", async () => {
      assert.equal(
        await service[fn](owner, ...args),
        true
      );

      verifyEmail(subject, expected);
    });
  }

  // Eight cross-account payment notification tests.
  for (const [fn, args] of payments) {
    await check(fn + " cross-account blocked", async () => {
      await assert.rejects(
        () => service[fn](other, ...args),
        /ownership mismatch/
      );

      assert.equal(emails.length, 0);
    });
  }

  // Four reminder content tests.
  for (const [fn, subject] of reminders) {
    await check(fn + " content and recipient", async () => {
      assert.equal(
        await service[fn](owner, [normal, rotation, loan]),
        true
      );

      verifyEmail(subject, [
        "Normal Payment",
        "Rotation Payment",
        "Loan EMI",
        "Rs. 10,000"
      ]);
    });
  }

  // Four mixed-account reminder tests.
  for (const [fn] of reminders) {
    await check(fn + " mixed-account blocked", async () => {
      await assert.rejects(
        () => service[fn](owner, [
          normal,
          { ...normal, user: other._id }
        ]),
        /ownership mismatch/
      );

      assert.equal(emails.length, 0);
    });
  }

  await check("Paid and settled records excluded", async () => {
    assert.equal(
      await service.sendDueTodayEmail(owner, [
        normalCompleted,
        completedLoan,
        settledLoan
      ]),
      false
    );

    assert.equal(emails.length, 0);
  });

  await check("Empty reminders do not send email", async () => {
    assert.equal(
      await service.sendDueTodayEmail(owner, []),
      false
    );

    assert.equal(emails.length, 0);
  });

  await check("Open loan completion rejected", async () => {
    await assert.rejects(
      () => service.sendLoanCompletedEmail(owner, loan),
      /Loan is not closed/
    );

    assert.equal(emails.length, 0);
  });

  await check("Unsettled loan settlement email rejected", async () => {
    await assert.rejects(
      () => service.sendLoanSettlementEmail(owner, loan),
      /Loan is not settled/
    );

    assert.equal(emails.length, 0);
  });

  await check("Payment email failure returns false", async () => {
    deliveryError = new Error("Mock provider failure");

    assert.equal(
      await service.sendInstallmentPaymentEmail(
        owner, normal, 2000
      ),
      false
    );
  });

  await check("Scheduled email error propagated", async () => {
    deliveryError = Object.assign(
      new Error("Mock rate limit"),
      { deliveryState: "retryable", status: 429 }
    );

    await assert.rejects(
      () => service.sendDueTodayEmail(owner, [normal]),
      error => error === deliveryError
    );
  });

  await check("Unsuccessful delivery returns false", async () => {
    deliveryResult = false;

    assert.equal(
      await service.sendInstallmentPaymentEmail(
        owner, normal, 2000
      ),
      false
    );
  });

  await check("Invalid reminder input rejected", async () => {
    await assert.rejects(
      () => service.sendDueTodayEmail(owner, null),
      /Invalid reminder records/
    );

    assert.equal(emails.length, 0);
  });

  console.log("\nALL " + passed + " CHECKS PASSED");
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
