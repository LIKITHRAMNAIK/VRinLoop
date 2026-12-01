
const {
  getISTDateKey,
  getDueDateRange,
} = require("../utils/notificationDates");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const {
  sendDueTodayEmail,
} = require("../services/notificationService");

const {
  reserveOrRetryEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
  markEmailInterrupted,
} = require("../utils/emailReservation");

const runDueTodayCron = async (
  testUserId = null,
  retryOnly = false,
  options = {}
) => {
  const runDate = options.runDate ?? new Date();

  const result = {
    type: "due_today",
    success: false,
    interrupted: false,
    usersFound: 0,
    eligibleUsers: 0,
    sent: 0,
    skipped: 0,
    retryable: 0,
    failed: 0,
    uncertain: 0,
    processingErrors: 0,
  };

  const assertExecution = async () => {
    try {
      if (
        result.interrupted ||
        getISTDateKey(new Date()) !==
          getISTDateKey(runDate)
      ) {
        throw new Error("Notification period expired");
      }

      if (
        options.assertExecution &&
        !(await options.assertExecution())
      ) {
        throw new Error("Notification execution lock lost");
      }

      // Recheck the period after asynchronous lock verification.
      if (
        getISTDateKey(new Date()) !==
        getISTDateKey(runDate)
      ) {
        throw new Error("Notification period expired");
      }

    } catch (error) {
      result.interrupted = true;
      throw error;
    }
  };

  try {
    if (
      !(runDate instanceof Date) ||
      !Number.isFinite(runDate.getTime())
    ) {
      throw new Error("Invalid notification execution date");
    }

    console.log("Running Due Today Cron...");

    const filter = {
      "notifications.dueToday": true,
    };

    if (process.env.NODE_ENV === "test") {
      if (!testUserId) {
        throw new Error("Test user ID is required");
      }

      filter._id = testUserId;
    }

    await assertExecution();

    const users = await User.find(filter);

    result.usersFound = users.length;

    const {
      start: today,
      end: todayEnd,
    } = getDueDateRange(0, 1, runDate);

    const todayKey = getISTDateKey(runDate);

    for (const user of users) {
      await assertExecution();

      const transactions = await Transaction.find({
        user: user._id,

        due_date: {
          $gte: today,
          $lt: todayEnd,
        },

        status: {
          $ne: "paid",
        },
      });

      const activeTransactions = transactions.filter(
        tx => tx.status !== "paid" && !tx.loan_settlement
      );

      if (activeTransactions.length === 0) {
        result.skipped++;
        continue;
      }

      result.eligibleUsers++;

      let reservation = null;
      let accepted = false;
      let deliveryStarted = false;

      try {
        await assertExecution();

        reservation = await reserveOrRetryEmail(
          user._id,
          "due_today",
          todayKey,
          null,
          retryOnly
        );

        if (!reservation) {
          result.skipped++;

          console.log(
            "[due_today] Duplicate reservation skipped"
          );

          continue;
        }

        await assertExecution();

        deliveryStarted = true;

        const emailSent = await sendDueTodayEmail(
          user,
          activeTransactions
        );

        if (emailSent !== true) {
          throw new Error(
            "Email acceptance not confirmed"
          );
        }

        accepted = true;

        await markEmailSent(reservation);

        result.sent++;

        console.log(
          process.env.NODE_ENV === "test" &&
          process.env.ENABLE_TEST_EMAIL !== "true"
            ? "[due_today] Simulated email completed"
            : "[due_today] Email accepted by Brevo"
        );

      } catch (error) {
        if (!reservation) {
          result.processingErrors++;

          console.error(
            "[due_today] Reservation processing failed"
          );

          if (result.interrupted) break;

          continue;
        }

        try {
          if (accepted) {
            await markEmailUncertain(reservation);

            result.uncertain++;

          } else if (!deliveryStarted) {
  const status = await markEmailInterrupted(
    reservation
  );

  result[status]++;

  console.log(
    "[due_today] Execution interrupted before delivery"
  );

          } else {
            const status = await markEmailFailure(
              reservation,
              error
            );

            result[status]++;
          }

        } catch {
          result.processingErrors++;

          console.error(
            "[due_today] Reservation status update failed"
          );
        }

        if (result.interrupted) break;
      }
    }

    await assertExecution();

    result.success =
      !result.interrupted &&
      result.processingErrors === 0;

  } catch {
    if (!result.interrupted) {
      result.processingErrors++;
    }

    console.error(
      "[due_today] Job execution incomplete"
    );
  }

  console.log("[due_today] Execution summary:", result);

  return result;
};

module.exports = {
  runDueTodayCron,
};
