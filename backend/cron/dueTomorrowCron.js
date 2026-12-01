
const {
  getISTDateKey,
  getDueDateRange,
} = require("../utils/notificationDates");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const {
  sendDueTomorrowEmail,
} = require("../services/notificationService");

const {
  reserveOrRetryEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
  markEmailInterrupted,
} = require("../utils/emailReservation");

const runDueTomorrowCron = async (
  testUserId = null,
  retryOnly = false,
  options = {}
) => {
  const runDate = options.runDate ?? new Date();

  const result = {
    type: "due_tomorrow",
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

    console.log("Running Due Tomorrow Cron...");

    const filter = {
      "notifications.dueTomorrow": true,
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
      start: tomorrow,
      end: tomorrowEnd,
    } = getDueDateRange(1, 1, runDate);

    const todayKey = getISTDateKey(runDate);

    for (const user of users) {
      await assertExecution();

      const transactions = await Transaction.find({
        user: user._id,

        due_date: {
          $gte: tomorrow,
          $lt: tomorrowEnd,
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
          "due_tomorrow",
          todayKey,
          null,
          retryOnly
        );

        if (!reservation) {
          result.skipped++;

          console.log(
            "[due_tomorrow] Duplicate reservation skipped"
          );

          continue;
        }

        await assertExecution();

        deliveryStarted = true;

        const emailSent = await sendDueTomorrowEmail(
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
            ? "[due_tomorrow] Simulated email completed"
            : "[due_tomorrow] Email accepted by Brevo"
        );

      } catch (error) {
        if (!reservation) {
          result.processingErrors++;

          console.error(
            "[due_tomorrow] Reservation processing failed"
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
    "[due_tomorrow] Execution interrupted before delivery"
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
            "[due_tomorrow] Reservation status update failed"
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
      "[due_tomorrow] Job execution incomplete"
    );
  }

  console.log("[due_tomorrow] Execution summary:", result);

  return result;
};

module.exports = {
  runDueTomorrowCron,
};
