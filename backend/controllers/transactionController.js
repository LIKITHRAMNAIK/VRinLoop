const Transaction = require("../models/Transaction");
const User = require("../models/User");
const { getLoanSummary } = require("../utils/loanSummary");
const { validateLoanEdit } = require("../utils/loanEdit");
const {
  calculateLoanSettlement,
} = require("../utils/loanSettlement");
const {
  getLoanFinancials,
} = require("../utils/loanFinancials");

const {
  getLoanSyncFields,
} = require("../utils/loanFieldSync");

const {
  toPaise,
  safeAdd,
  safeMultiply,
} = require("../utils/money");

const {
  validateLoanCreation,
  addMonthsClamped,
} = require("../utils/loanCreation");
const {
  sendInstallmentPaymentEmail,
  sendNormalCompletedEmail,
  sendRotationCompletedEmail,
  sendRotationExtendedEmail,
  sendLoanCreatedEmail,
  sendLoanEmiPaymentEmail,
  sendLoanCompletedEmail,
  sendLoanSettlementEmail,
} = require(
  "../services/notificationService"
);

const sendPaymentEmailSafely = (sendEmail, ...args) => {
  Promise.resolve()
    .then(() => sendEmail(...args))
    .then((emailSent) => {
      if (emailSent !== true) {
        console.error(
          `${sendEmail.name}: Email request failed`
        );
      }
    })
    .catch((error) => {
      console.error(
        `${sendEmail.name}:`,
        error.message
      );
    });
};
exports.extendTransaction = async (req, res) => {
  try {
    const { id } = req.params;
    let { new_due_date, extra_interest, interest_paid } = req.body;

    const transaction = await Transaction.findOne({
      _id: id,

      user: req.user.id,
    });

    if (!transaction) {
  return res.status(404).json({ message: "Transaction not found" });
}

// Prevent loan closure bypass through extensions
if (transaction.transaction_type === "loan") {
  return res.status(400).json({
    message: "Loan transactions cannot use rotation extensions.",
  });
}

// âœ… Safe date
if (!new_due_date) {
  return res.status(400).json({ message: "New due date required" });
}

// âœ… Safe number conversion
extra_interest = parseFloat(extra_interest);
if (isNaN(extra_interest)) extra_interest = 0;

// âœ… Safe boolean
interest_paid = interest_paid === true || interest_paid === "true";

// âœ… Push extension safely
transaction.extensions.push({
  old_due_date: transaction.due_date,
  new_due_date: new Date(new_due_date),
  extra_interest,
  interest_paid,
  date: new Date(),
});

transaction.due_date = new Date(new_due_date);
transaction.status = "extended";

await transaction.save();

let totalInterest =
  Number(
    transaction.base_interest || 0
  );

transaction.extensions.forEach(
  (ext) => {

    if (ext.interest_paid) {

      totalInterest =
        Number(
          ext.extra_interest || 0
        );

    } else {

      totalInterest +=
        Number(
          ext.extra_interest || 0
        );
    }
  }
);

const finalTotal =
  Number(
    transaction.principal_amount
  ) + totalInterest;

const latestExtension =
  transaction.extensions[
    transaction.extensions.length - 1
  ];

sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendRotationExtendedEmail(user, transaction,
  latestExtension,
  totalInterest,
  finalTotal);
});

res.json(transaction);
  } catch (error) {
    console.error("Extend Transaction Error:", error.name);
    res.status(500).json({ message: error.message });
  }
};

exports.getTransactions = async (req, res) => {
  try {
    const transactions = await Transaction.find({
      user: req.user.id,
    })

      .sort({
        createdAt: -1,
      });
    res.json(transactions);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getDashboard = async (req, res) => {
  try {
    const transactions = await Transaction.find({
      user: req.user.id,
    });

    const loanSummary = getLoanSummary(transactions);

    let incoming = 0;
    let outgoing = 0;
    let principal = 0;
    let interest = 0;

    transactions.forEach((tx) => {
      // ================= AUTO OVERDUE =================

      if (tx.status !== "paid") {
        const todayDate = new Date();

        todayDate.setHours(0, 0, 0, 0);

        const dueDate = new Date(tx.due_date);

        dueDate.setHours(0, 0, 0, 0);

        if (dueDate < todayDate) {
          tx.status = "overdue";
        }
      }

      const isActive = tx.status !== "paid";
      // Loans are calculated separately using loanSummary
if (tx.transaction_type === "loan") {
  return;
}

      // ðŸ”¥ NORMAL (INSTALLMENT)
      if (tx.transaction_type === "normal") {
        const paid = tx.paid_amount || 0;
        const balance = tx.principal_amount - paid;

        if (balance > 0) {
          principal += balance;

          if (tx.type === "incoming") {
            incoming += balance;
          } else {
            outgoing += balance;
          }
        }

        return;
      }

      // ðŸ”¥ ROTATION / LOAN
      if (isActive) {

        // ================= ROTATION =================

        let totalInterest = Number(tx.base_interest || 0);

        tx.extensions?.forEach((ext) => {
          if (ext.interest_paid) {
            totalInterest = Number(ext.extra_interest || 0);
          } else {
            totalInterest += Number(ext.extra_interest || 0);
          }
        });

        const finalInterest =
          tx.status === "paid"
            ? Number(tx.final_interest || totalInterest)
            : totalInterest;

        const total =
          tx.status === "paid"
            ? Number(tx.final_total || tx.principal_amount + finalInterest)
            : tx.principal_amount + finalInterest;

        principal += tx.principal_amount;
        interest += totalInterest;

        if (tx.type === "incoming") {
          incoming += total;
        } else {
          outgoing += total;
        }
      }
    });

    // Preserve normal and rotation totals separately
const nonLoanSummary = {
  incoming,
  outgoing,
  interest,
  principal,
  net: incoming - outgoing,
};

// Restore original dashboard calculation
const totalIncoming = incoming;
const totalOutgoing = outgoing + loanSummary.outstandingAmount;

res.json({
  incoming: totalIncoming,
  outgoing: totalOutgoing,
  interest,
  principal,
  net: totalIncoming - totalOutgoing,

  financialSummaryComplete: loanSummary.isComplete,

  nonLoanSummary,
  loanSummary,
});
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getByDateRange = async (req, res) => {
  try {
    const { start, end } = req.query;

    const transactions = await Transaction.find({
      user: req.user.id,

      due_date: {
        $gte: new Date(start),

        $lte: new Date(end),
      },
    });

    const loanSummary = getLoanSummary(transactions);

    let incoming = 0;
    let outgoing = 0;
    let interest = 0;

    transactions.forEach((tx) => {
      let totalInterest = tx.base_interest;

      tx.extensions.forEach((ext) => {
        if (ext.interest_paid) {
          totalInterest = ext.extra_interest;
        } else {
          totalInterest += ext.extra_interest;
        }
      });

      const total = tx.principal_amount + totalInterest;

      if (tx.type === "incoming") {
        incoming += total;
        interest += totalInterest;
      } else {
        outgoing += total;
      }
    });

    res.json({
  incoming,
  outgoing,
  interest,
  net: incoming - outgoing,
  count: transactions.length,
  loanSummary,
  loanSummaryScope: "due_date",
});
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
exports.closeLoan = async (req, res) => {
  try {
    const { id } = req.params;

    const {
      settlementAmount,
      reason = "",
      expectedCompletedEmi,
      expectedRemainingEmi,
      expectedEmiAmount,
      expectedVersion,
    } = req.body || {};

    // ================= REQUEST VALIDATION =================

    if (
      !/^[a-fA-F0-9]{24}$/.test(id)
    ) {
      return res.status(400).json({
        message: "Invalid loan ID",
      });
    }

    if (
      typeof settlementAmount !== "number" ||
      !Number.isFinite(settlementAmount) ||
      settlementAmount < 0
    ) {
      return res.status(400).json({
        message: "Invalid settlement amount",
      });
    }

    if (
      typeof reason !== "string" ||
      reason.trim().length > 500
    ) {
      return res.status(400).json({
        message: "Invalid closing reason",
      });
    }

    if (
      !Number.isSafeInteger(expectedCompletedEmi) ||
      expectedCompletedEmi < 0 ||
      !Number.isSafeInteger(expectedRemainingEmi) ||
      expectedRemainingEmi < 1 ||
      typeof expectedEmiAmount !== "number" ||
      !Number.isFinite(expectedEmiAmount) ||
      expectedEmiAmount <= 0 ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return res.status(400).json({
        message: "Invalid settlement confirmation details",
      });
    }

    // ================= ACCOUNT OWNERSHIP =================

    const tx = await Transaction.findOne({
      _id: id,
      user: req.user.id,
      transaction_type: "loan",
    });

    if (!tx) {
      return res.status(404).json({
        message: "Loan not found",
      });
    }

    // ================= CLOSURE VALIDATION =================

    if (
      tx.status === "paid" ||
      tx.loan_settlement ||
      tx.remaining_emi <= 0
    ) {
      return res.status(409).json({
        message: "Loan is already closed",
      });
    }

    if (
      tx.completed_emi !== expectedCompletedEmi ||
      tx.remaining_emi !== expectedRemainingEmi ||
      tx.emi_amount !== expectedEmiAmount ||
      tx.__v !== expectedVersion
    ) {
      return res.status(409).json({
        message:
          "Loan details changed. Please refresh and confirm again.",
      });
    }

    // ================= SETTLEMENT CALCULATION =================

    let settlement;

    try {
      settlement = calculateLoanSettlement(
        tx,
        settlementAmount
      );
    } catch (error) {
      return res.status(400).json({
        message: error.message,
      });
    }

    // ================= ATOMIC LOAN CLOSURE =================

const closedAt = new Date();

const settlementRecord = {
  amount: settlement.amount,
  outstanding_before: settlement.outstanding_before,
  waived_amount: settlement.waived_amount,
  cancelled_emis: settlement.cancelled_emis,
  previous_emi_paid: settlement.previous_emi_paid,
  previous_penalty_paid: settlement.previous_penalty_paid,
  closed_at: closedAt,
  reason: reason.trim(),
};

let synchronizedFields;

try {
  synchronizedFields = getLoanSyncFields({
    ...tx.toObject(),
    status: "paid",
    remaining_emi: 0,
    loan_settlement: settlementRecord,
  });

} catch (error) {
  return res.status(400).json({
    message: error.message,
  });
}

const updatedLoan = await Transaction.findOneAndUpdate(
  {
    _id: tx._id,
    user: req.user.id,
    transaction_type: "loan",
    status: tx.status,
    completed_emi: tx.completed_emi,
    remaining_emi: tx.remaining_emi,
    emi_amount: tx.emi_amount,
    updatedAt: tx.updatedAt,
    __v: tx.__v,
    loan_settlement: { $exists: false },
  },
  {
    $set: {
  status: "paid",
  remaining_emi: 0,
  loan_settlement: settlementRecord,

  ...synchronizedFields,
},

    $inc: {
      __v: 1,
    },
  },
  {
    returnDocument: "after",
    runValidators: true,
  }
);

if (!updatedLoan) {
  return res.status(409).json({
    message:
      "Loan details changed. Please refresh and confirm again.",
  });
}

sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendLoanSettlementEmail(user, updatedLoan);
});

return res.status(200).json(updatedLoan);

  } catch (error) {
    console.error("Close loan error:", error);

    return res.status(500).json({
      message: "Unable to close loan",
    });
  }
};


exports.payLoanEmi = async (req, res) => {
  try {
    const { id } = req.params;

    const tx = await Transaction.findOne({
      _id: id,
      user: req.user.id,
    });

    if (!tx) {
      return res.status(404).json({
        message: "Loan not found",
      });
    }

    // ================= SAFE DEFAULTS =================

    if (!tx.emi_history) {
      tx.emi_history = [];
    }

    if (tx.completed_emi === undefined) {
      tx.completed_emi = 0;
    }

    if (tx.remaining_emi === undefined) {
      tx.remaining_emi = Number(tx.loan_duration || 0);
    }

    // ================= VALIDATION =================

    if (tx.transaction_type !== "loan") {
      return res.status(400).json({
        message: "Not a loan transaction",
      });
    }

    // Prevent payments on settled loans
    if (tx.loan_settlement) {
      return res.status(409).json({
        message: "This loan has already been settled.",
      });
    }

    if (tx.status === "paid" || tx.remaining_emi <= 0) {
      return res.status(400).json({
        message: "Loan already completed",
      });
    }

    // ================= EMI COUNT =================

    const emiCount = req.body.emiCount;
    const penaltyAmount = req.body.penaltyAmount;

    // Validate EMI count
    if (
      !Number.isSafeInteger(emiCount) ||
      emiCount < 1 ||
      emiCount > tx.remaining_emi
    ) {
      return res.status(400).json({
        message: "Invalid EMI count",
      });
    }

    // Validate penalty amount
    if (
      typeof penaltyAmount !== "number" ||
      !Number.isFinite(penaltyAmount) ||
      penaltyAmount < 0
    ) {
      return res.status(400).json({
        message: "Invalid penalty amount",
      });
    }

    // ================= CONFIRMATION VALIDATION =================

    const {
      expectedCompletedEmi,
      expectedRemainingEmi,
      expectedEmiAmount,
    } = req.body;

    if (
      !Number.isSafeInteger(expectedCompletedEmi) ||
      expectedCompletedEmi < 0 ||
      !Number.isSafeInteger(expectedRemainingEmi) ||
      expectedRemainingEmi < 1 ||
      typeof expectedEmiAmount !== "number" ||
      !Number.isFinite(expectedEmiAmount) ||
      expectedEmiAmount <= 0
    ) {
      return res.status(400).json({
        message: "Invalid payment confirmation details",
      });
    }

    // Reject outdated payment confirmations
    if (
      tx.completed_emi !== expectedCompletedEmi ||
      tx.remaining_emi !== expectedRemainingEmi ||
      tx.emi_amount !== expectedEmiAmount
    ) {
      return res.status(409).json({
        message: "Loan details changed. Please refresh and confirm again.",
      });
    }

    const safeCount = emiCount;

// ================= FINANCIAL SAFETY VALIDATION =================

try {
  // Validate existing loan financial details
  const financials = getLoanFinancials(tx);

  // Convert payment amounts to integer paise
  const emiPaise = toPaise(
    financials.emiAmount,
    "EMI amount"
  );

  const penaltyPaise = toPaise(
    penaltyAmount,
    "penalty amount"
  );

  // Calculate total payment for selected EMIs
  const totalEmiPaise = safeMultiply(
    emiPaise,
    safeCount
  );

  const totalPenaltyPaise = safeMultiply(
    penaltyPaise,
    safeCount
  );

  const totalPaymentPaise = safeAdd(
    totalEmiPaise,
    totalPenaltyPaise
  );

  // Validate cumulative actual receipts
  safeAdd(
    toPaise(financials.actualReceived),
    totalPaymentPaise
  );

  // Validate projected receipts including new penalties
  safeAdd(
    toPaise(financials.expectedTotalReceipts),
    totalPenaltyPaise
  );

} catch (error) {
  return res.status(400).json({
    message: error.message,
  });
}

// ================= ATOMIC PAYMENT SNAPSHOT =================
    const originalLoanState = {
      _id: tx._id,
      user: req.user.id,
      transaction_type: "loan",
      status: tx.status,
      completed_emi: tx.completed_emi,
      remaining_emi: tx.remaining_emi,
      emi_amount: tx.emi_amount,
      updatedAt: tx.updatedAt,
      __v: tx.__v,
      loan_settlement: { $exists: false },
    };

    const originalHistoryLength = tx.emi_history.length;

    // ================= EMI LOOP =================

    for (let i = 0; i < safeCount; i++) {
      const currentMonth = tx.completed_emi + 1;

      const paidDate = new Date();

      const dueDate = new Date(tx.start_date);

      // Actual EMI month
      dueDate.setMonth(
        dueDate.getMonth() + tx.completed_emi
      );

      // ================= EMI STATUS =================

      let emiStatus = "paid";
      let lateDays = 0;

      const comparePaidDate = new Date(paidDate);
      const compareDueDate = new Date(dueDate);

      comparePaidDate.setHours(0, 0, 0, 0);
      compareDueDate.setHours(0, 0, 0, 0);

      if (comparePaidDate > compareDueDate) {
        emiStatus = "late";

        const timeDifference =
          comparePaidDate.getTime() -
          compareDueDate.getTime();

        lateDays = Math.round(
          timeDifference / (1000 * 60 * 60 * 24)
        );
      }

      if (comparePaidDate < compareDueDate) {
        emiStatus = "advance";
      }

      // ================= EMI HISTORY =================

      tx.emi_history.push({
        amount: tx.emi_amount,
        month_number: currentMonth,
        paid_date: paidDate,
        status: emiStatus,
        late_days: lateDays,
        penalty_amount: penaltyAmount,
      });

      tx.completed_emi += 1;
      tx.remaining_emi -= 1;
    }

    // ================= NEXT EMI DATE =================

    if (tx.remaining_emi > 0) {
      const currentDueDate = new Date(tx.due_date);

      currentDueDate.setMonth(
        currentDueDate.getMonth() + safeCount
      );

      tx.due_date = currentDueDate;
    }

    // ================= AUTO COMPLETE =================

if (tx.remaining_emi <= 0) {
  tx.status = "paid";
  tx.paid_date = new Date();
}

// ================= FINAL FINANCIAL VALIDATION =================

let synchronizedFields;

try {
  synchronizedFields = getLoanSyncFields(tx);

} catch (error) {
  return res.status(400).json({
    message: error.message,
  });
}

// ================= ATOMIC PAYMENT UPDATE =================
    const updatedLoan = await Transaction.findOneAndUpdate(
      originalLoanState,
      {
        $set: {
  completed_emi: tx.completed_emi,
  remaining_emi: tx.remaining_emi,
  due_date: tx.due_date,
  status: tx.status,

  ...synchronizedFields,
},
        $push: {
          emi_history: {
            $each: tx.emi_history.slice(originalHistoryLength),
          },
        },
        $inc: {
          __v: 1,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    );

    if (!updatedLoan) {
      return res.status(409).json({
        message: "Loan details changed. Please refresh and confirm again.",
      });
    }

    // ================= EMAIL NOTIFICATIONS =================

    const user = await User.findById(req.user.id);

    const paidAmount =
      safeCount * Number(updatedLoan.emi_amount || 0);

    if (updatedLoan.status === "paid") {
      sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendLoanCompletedEmail(user, updatedLoan);
});
    } else {
      sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendLoanEmiPaymentEmail(user, updatedLoan,
        safeCount,
        paidAmount, safeCount * penaltyAmount);
});
    }

    res.json(updatedLoan);
  } catch (error) {
    console.error("Transaction Error:", error.name);

    res.status(500).json({
      message: error.message,
    });
  }
};



exports.markAsPaid = async (req, res) => {
  try {
    const tx = await Transaction.findOne({
      _id: req.params.id,

      user: req.user.id,
    });

    if (!tx) {
      return res.status(404).json({
        message: "Transaction not found",
      });
    }

    // Prevent bypassing the dedicated loan payment process
    if (tx.transaction_type === "loan") {
      return res.status(400).json({
        message:
          "Use the EMI payment or loan settlement process for loans.",
      });
    }
    // ================= NORMAL PAYMENT =================

    if (tx.transaction_type === "normal") {
      const amount = Number(req.body.amount || 0);

      tx.paid_amount = (tx.paid_amount || 0) + amount;

      tx.installments.push({
        amount,
        date: new Date(),
      });

      tx.last_payment_date = new Date();

            if (tx.paid_amount >= tx.principal_amount) {
        tx.status = "paid";

        tx.paid_date = new Date();
      }

      await tx.save();

if (tx.status === "paid") {
  sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendNormalCompletedEmail(user, tx,
    amount);
});
} else {
  sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendInstallmentPaymentEmail(user, tx,
    amount);
});
}

return res.json(tx);
    }

    // ================= ROTATION / LOAN =================

    let totalInterest = Number(tx.base_interest || 0);

    tx.extensions.forEach((ext) => {
      if (ext.interest_paid) {
        totalInterest = Number(ext.extra_interest || 0);
      } else {
        totalInterest += Number(ext.extra_interest || 0);
      }
    });

    // âœ… USE SNAPSHOT FOR PAID
    if (tx.status === "paid") {
      totalInterest = tx.final_interest || totalInterest;
    }

    // ================= EARLY PAY =================

    if (req.body.earlyPay) {
      tx.early_paid = true;

      tx.early_paid_interest = Number(req.body.newInterest || 0);

      totalInterest = tx.early_paid_interest;
    }

    const finalTotal = tx.principal_amount + totalInterest;

    tx.status = "paid";

    tx.paid_date = new Date();

    // ðŸ”¥ IMPORTANT SNAPSHOTS

    tx.final_interest = totalInterest;

    tx.final_total = finalTotal;

    tx.final_due_date =
      tx.extensions?.length > 0
        ? tx.extensions[tx.extensions.length - 1].new_due_date
        : tx.due_date;

    tx.final_extensions = [...tx.extensions];

    await tx.save();

if (tx.transaction_type === "rotation") {
  sendPaymentEmailSafely(async () => {
  const user = await User.findById(req.user.id);
  return sendRotationCompletedEmail(user, tx,
    totalInterest,
    finalTotal);
});
}

return res.json(tx);
  } catch (err) {
    console.error("Transaction Error:", err.name);

    res.status(500).json({
      message: "Server Error",
    });
  }
};

exports.getByPerson = async (req, res) => {
  try {
    const { name } = req.params;

    const transactions = await Transaction.find({
      user: req.user.id,

      person_name: {
        $regex: new RegExp(`^${name}$`, "i"),
      },
    })

            .sort({
        createdAt: -1,
      });

    const loanSummary = getLoanSummary(transactions);

    let principal = 0;
    let interest = 0;
    let incoming = 0; // âœ… ADD
    let outgoing = 0; // âœ… ADD

    transactions.forEach((tx) => {
      if (tx.status === "paid") return; // ðŸ”¥ ignore paid

      let totalInterest = tx.base_interest;

      tx.extensions.forEach((ext) => {
        if (ext.interest_paid) {
          totalInterest = ext.extra_interest;
        } else {
          totalInterest += ext.extra_interest;
        }
      });

      const total = tx.principal_amount + totalInterest;

      principal += tx.principal_amount;

      if (tx.type === "incoming") {
        incoming += total;
        interest += totalInterest;
      } else {
        outgoing += total;
      }
    });

    res.json({
  transactions,
  summary: {
    principal,
    interest,
    net: principal + interest,
    loanSummary,
  },
});
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateTransaction = async (req, res) => {
  try {
    const { id } = req.params;

    const tx = await Transaction.findOne({
      _id: id,
      user: req.user.id,
    });

    if (!tx) {
      return res.status(404).json({
        message: "Transaction not found",
      });
    }

    // ================= SECURE LOAN EDIT =================

    if (tx.transaction_type === "loan") {
      if (tx.loan_settlement || tx.status === "paid") {
        return res.status(409).json({
          message: "Closed loans cannot be edited.",
        });
      }

      const expectedVersion = req.body.expectedVersion;

      if (
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 0
      ) {
        return res.status(400).json({
          message: "Invalid loan version. Please refresh.",
        });
      }

      if (expectedVersion !== tx.__v) {
        return res.status(409).json({
          message:
            "Loan details changed. Please refresh and try again.",
        });
      }

      let updatedFields;

      try {
        updatedFields = validateLoanEdit(
          tx.toObject(),
          req.body
        );
      } catch (error) {
        return res.status(400).json({
          message: error.message,
        });
      }

      // Preserve existing extension records
      const extensions = tx.toObject().extensions || [];

      if (extensions.length > 0) {
        extensions[extensions.length - 1].new_due_date =
          updatedFields.due_date;
      }

      // ================= ATOMIC UPDATE =================

      const updatedLoan = await Transaction.findOneAndUpdate(
        {
          _id: tx._id,
          user: req.user.id,
          transaction_type: "loan",
          status: tx.status,
          updatedAt: tx.updatedAt,
          __v: tx.__v,
          loan_settlement: { $exists: false },
        },
        {
          $set: {
            ...updatedFields,
            extensions,
          },
          $inc: {
            __v: 1,
          },
        },
        {
          returnDocument: "after",
          runValidators: true,
        }
      );

      if (!updatedLoan) {
        return res.status(409).json({
          message:
            "Loan details changed. Please refresh and try again.",
        });
      }

      return res.json(updatedLoan);
    }

    // ================= NORMAL AND ROTATION =================
    // Preserve existing behaviour

    tx.principal_amount = req.body.principal_amount;

    tx.start_date = req.body.start_date;

    tx.loan_duration =
      req.body.loan_duration || tx.loan_duration;

    tx.emi_amount =
      req.body.emi_amount || tx.emi_amount;

    tx.interest_type =
      req.body.interest_type || tx.interest_type;

    if (tx.extensions && tx.extensions.length > 0) {
      tx.extensions[
        tx.extensions.length - 1
      ].new_due_date = req.body.due_date;

      tx.due_date = req.body.due_date;
    } else {
      tx.due_date = req.body.due_date;
    }

    await tx.save();

    return res.json(tx);
  } catch (error) {
    console.error("Transaction Error:", error.name);

    return res.status(500).json({
      message: error.message,
    });
  }
};

exports.deleteTransaction = async (req, res) => {
  try {
    const { id } = req.params;

    const deletedTransaction = await Transaction.findOneAndDelete({
  _id: id,
  user: req.user.id,
});

if (!deletedTransaction) {
  return res.status(404).json({
    message: "Transaction not found",
  });
}

res.json({ message: "Deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};


exports.addTransaction = async (req, res) => {
  try {
    // ================= LOAN CREATION VALIDATION =================

    let validatedLoan = null;

    if (req.body.transaction_type === "loan") {
      try {
        validatedLoan = validateLoanCreation(req.body);
      } catch (error) {
        return res.status(400).json({
          message: error.message,
        });
      }
    }

    const {
      loan_mode,
      already_paid_months,
      last_paid_date,
    } = req.body;

    // ================= EMI COUNTS =================

    let completedEmi = 0;
    let remainingEmi = 0;

    if (validatedLoan) {
      completedEmi = validatedLoan.completedEmis;
      remainingEmi = validatedLoan.remainingEmis;
    }

    // ================= HISTORICAL EMI GENERATION =================

    const emiHistory = [];

    if (
      validatedLoan &&
      loan_mode === "existing"
    ) {
      const startDate = new Date(
        `${req.body.start_date}T00:00:00.000Z`
      );

      for (let i = 0; i < completedEmi; i++) {
        const paidDate = addMonthsClamped(
          startDate,
          i
        );

        // Preserve the explicitly supplied final payment date
        if (i === completedEmi - 1 && last_paid_date) {
          paidDate.setTime(
            new Date(
              `${last_paid_date}T00:00:00.000Z`
            ).getTime()
          );
        }

        emiHistory.push({
          amount: Number(req.body.emi_amount),
          month_number: i + 1,
          paid_date: paidDate,
        });
      }
    }

    // ================= NORMAL TRANSACTION CALCULATIONS =================

    const totalPaid =
      req.body.installments?.reduce(
        (sum, inst) => sum + Number(inst.amount),
        0
      ) || 0;

    const remainingBalance =
      Number(req.body.principal_amount) - totalPaid;

    // ================= ROTATION COMPLETION =================

    let finalInterest = null;
    let finalTotal = null;

    if (
      req.body.transaction_type === "rotation" &&
      req.body.rotation_entry_mode === "completed"
    ) {
      let totalInterest = Number(
        req.body.base_interest || 0
      );

      req.body.extensions?.forEach((ext) => {
        if (ext.interest_paid) {
          totalInterest = Number(
            ext.extra_interest || 0
          );
        } else {
          totalInterest += Number(
            ext.extra_interest || 0
          );
        }
      });

      finalInterest = totalInterest;

      finalTotal =
        Number(req.body.principal_amount) +
        totalInterest;
    }

    // ================= CREATE TRANSACTION =================

    const transaction = new Transaction({
      user: req.user.id,

      installments: req.body.installments || [],

      total_paid_amount: totalPaid,

      remaining_balance: remainingBalance,

      last_payment_date:
        req.body.installments?.length > 0
          ? req.body.installments[
              req.body.installments.length - 1
            ].date
          : null,

      person_name: req.body.person_name,

      type: req.body.type,

      transaction_type: req.body.transaction_type,

      principal_amount: Number(
        req.body.principal_amount
      ),

      base_interest: Number(
        req.body.base_interest
      ),

      start_date: req.body.start_date,

      due_date: req.body.due_date,

      notes: req.body.notes,

      paid_date:
        req.body.installments?.length > 0
          ? req.body.installments[
              req.body.installments.length - 1
            ].date
          : req.body.paid_date || null,

      loan_duration: validatedLoan
        ? validatedLoan.duration
        : Number(req.body.loan_duration || 0),

      emi_amount: Number(
        req.body.emi_amount || 0
      ),

      interest_type:
        req.body.interest_type || "flat",

      completed_emi: completedEmi,

      remaining_emi: remainingEmi,

      emi_history: emiHistory,

      final_interest: finalInterest,

      final_total: finalTotal,

      final_due_date: req.body.due_date,

      final_extensions: (
        req.body.extensions || []
      ).map((ext) => ({
        old_due_date: ext.old_due_date,
        new_due_date: ext.new_due_date,
        extra_interest: Number(
          ext.extra_interest || 0
        ),
        interest_paid: ext.interest_paid || false,
      })),

      status:
        req.body.transaction_type === "rotation"
          ? req.body.rotation_entry_mode === "completed"
            ? "paid"
            : "pending"
          : req.body.transaction_type === "loan"
            ? remainingEmi <= 0
              ? "paid"
              : "pending"
            : req.body.entry_mode === "completed"
              ? totalPaid >= Number(
                  req.body.principal_amount
                )
                ? "paid"
                : "pending"
              : "pending",

      paid_amount:
        req.body.transaction_type === "normal"
          ? totalPaid
          : 0,
    });

    // ================= LOAN FINANCIAL FIELD SYNCHRONIZATION =================

if (transaction.transaction_type === "loan") {
  try {
    const synchronizedFields =
      getLoanSyncFields(transaction);

    transaction.set(synchronizedFields);

  } catch (error) {
    return res.status(400).json({
      message: error.message,
    });
  }
}

await transaction.save();

// ================= LOAN CREATION EMAIL =================
    if (transaction.transaction_type === "loan") {
      sendPaymentEmailSafely(
        async () => {
          const user = await User.findById(
            req.user.id
          );

          if (!user || !user.email) {
            throw new Error(
              "Loan creation email recipient not found"
            );
          }

          return sendLoanCreatedEmail(
            user,
            transaction,
            loan_mode
          );
        }
      );
    }

    return res.status(201).json(transaction);

  } catch (error) {
    console.error(
      "Transaction Creation Error:",
      error
    );

    return res.status(500).json({
      message: error.message,
    });
  }
};

    const updateLoanHistoryDate = async (req, res) => {
  try {
    const { txId, emiIndex, paid_date } = req.body || {};

    // Validate EMI index
    if (
      !Number.isSafeInteger(emiIndex) ||
      emiIndex < 0
    ) {
      return res.status(400).json({
        message: "Invalid EMI index",
      });
    }

    // Validate payment date
    if (
      typeof paid_date !== "string" ||
      !paid_date.trim() ||
      !Number.isFinite(new Date(paid_date).getTime())
    ) {
      return res.status(400).json({
        message: "Invalid payment date",
      });
    }

    const transaction = await Transaction.findOne({
      _id: txId,

      user: req.user.id,
    });

    if (!transaction) {
      return res.status(404).json({
        message: "Loan not found",
      });
    }

    // Ensure this endpoint only modifies loan transactions
if (transaction.transaction_type !== "loan") {
  return res.status(400).json({
    message: "Not a loan transaction",
  });
}

// Protect settled loan payment history
if (transaction.loan_settlement) {
  return res.status(409).json({
    message: "Settled loan payment history cannot be edited.",
  });
}


    if (!transaction.emi_history || !transaction.emi_history[emiIndex]) {
      return res.status(404).json({
        message: "EMI not found",
      });
    }

    const emi = transaction.emi_history[emiIndex];

    emi.paid_date = paid_date;

    // ================= RECALCULATE STATUS =================

    const comparePaidDate = new Date(paid_date);

    comparePaidDate.setHours(0, 0, 0, 0);

    const dueDate = new Date(transaction.start_date);

    dueDate.setMonth(dueDate.getMonth() + emiIndex);

    dueDate.setHours(0, 0, 0, 0);

    let emiStatus = "paid";

    let lateDays = 0;

    if (comparePaidDate > dueDate) {
      emiStatus = "late";

      lateDays = Math.round(
        (comparePaidDate - dueDate) / (1000 * 60 * 60 * 24),
      );
    }

    if (comparePaidDate < dueDate) {
      emiStatus = "advance";
    }

    emi.status = emiStatus;

emi.late_days = lateDays;

// ================= LOAN FINANCIAL FIELD SYNCHRONIZATION =================

let synchronizedFields;

try {
  synchronizedFields = getLoanSyncFields(transaction);

} catch (error) {
  return res.status(400).json({
    message: error.message,
  });
}

// ================= ATOMIC EMI HISTORY UPDATE =================

const updatedLoan = await Transaction.findOneAndUpdate(
  {
    _id: transaction._id,
    user: req.user.id,
    transaction_type: "loan",
    status: transaction.status,
    updatedAt: transaction.updatedAt,
    __v: transaction.__v,
    loan_settlement: { $exists: false },
  },
  {
    $set: {
  [`emi_history.${emiIndex}.paid_date`]: emi.paid_date,
  [`emi_history.${emiIndex}.status`]: emi.status,
  [`emi_history.${emiIndex}.late_days`]: emi.late_days,

  ...synchronizedFields,
},
    $inc: {
      __v: 1,
    },
  },
  {
    returnDocument: "after",
    runValidators: true,
  }
);

if (!updatedLoan) {
  return res.status(409).json({
    message:
      "Loan details changed. Please refresh and try again.",
  });
}

return res.json({
  message: "EMI date updated",
});
  } catch (err) {
    console.error("Transaction Error:", err.name);

    res.status(500).json({
      message: "Server Error",
    });
  }
};

module.exports = {
  addTransaction: exports.addTransaction,
  extendTransaction: exports.extendTransaction,
  getTransactions: exports.getTransactions,
  getDashboard: exports.getDashboard,
  getByDateRange: exports.getByDateRange,
  markAsPaid: exports.markAsPaid,
  getByPerson: exports.getByPerson,
  updateTransaction: exports.updateTransaction,
  deleteTransaction: exports.deleteTransaction,
  payLoanEmi: exports.payLoanEmi,
closeLoan: exports.closeLoan,
updateLoanHistoryDate,
};
