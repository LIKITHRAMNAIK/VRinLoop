
const {
  getISTWeekKey,
  getISTWeekRange,
} = require("../utils/notificationDates");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const {
  sendWeeklyUpcomingEmail,
} = require("../services/notificationService");

const {
  reserveOrRetryEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
  markEmailInterrupted,
} = require("../utils/emailReservation");

const runWeeklyUpcomingCron = async (
  testUserId = null,
  retryOnly = false,
  options = {}
) => {
  const runDate = options.runDate ?? new Date();

  const result = {
    type: "weekly_upcoming",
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
        getISTWeekKey(new Date()) !==
          getISTWeekKey(runDate)
      ) {
        throw new Error("Notification week expired");
      }

      if (
        options.assertExecution &&
        !(await options.assertExecution())
      ) {
        throw new Error("Notification execution lock lost");
      }

      // Recheck the period after asynchronous lock verification.
      if (
        getISTWeekKey(new Date()) !==
        getISTWeekKey(runDate)
      ) {
        throw new Error("Notification week expired");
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

    console.log("Running Weekly Upcoming Cron...");

    const filter = {
      "notifications.weeklyUpcoming": true,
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
      start: startDate,
      end: endDate,
    } = getISTWeekRange(runDate);

    const weekKey = getISTWeekKey(runDate);

    const weekEnd = new Date(
      weekKey + "T00:00:00.000Z"
    );

    weekEnd.setUTCDate(
      weekEnd.getUTCDate() + 7
    );

    const legacyRange = {
      start: weekKey,
      end: weekEnd.toISOString().slice(0, 10),
    };

    for (const user of users) {
      await assertExecution();

      const transactions = await Transaction.find({
        user: user._id,

        due_date: {
          $gte: startDate,
          $lt: endDate,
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
          "weekly_upcoming",
          weekKey,
          legacyRange,
          retryOnly
        );

        if (!reservation) {
          result.skipped++;

          console.log(
            "[weekly_upcoming] Duplicate reservation skipped"
          );

          continue;
        }

        await assertExecution();

        deliveryStarted = true;

        const emailSent = await sendWeeklyUpcomingEmail(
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
            ? "[weekly_upcoming] Simulated email completed"
            : "[weekly_upcoming] Email accepted by Brevo"
        );

      } catch (error) {
        if (!reservation) {
          result.processingErrors++;

          console.error(
            "[weekly_upcoming] Reservation processing failed"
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
              "[weekly_upcoming] Execution interrupted before delivery"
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
            "[weekly_upcoming] Reservation status update failed"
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
      "[weekly_upcoming] Job execution incomplete"
    );
  }

  console.log(
    "[weekly_upcoming] Execution summary:",
    result
  );

  return result;
};

module.exports = {
  runWeeklyUpcomingCron,
};
