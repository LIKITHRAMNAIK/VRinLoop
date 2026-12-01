const { getISTWeekKey, getISTWeekRange } = require("../utils/notificationDates");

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
} = require("../utils/emailReservation");

const runWeeklyUpcomingCron =
  async (testUserId = null, retryOnly = false) => {
  const runDate = new Date();
    try {

      console.log(
        "Running Weekly Upcoming Cron..."
      );

      const filter = {
  "notifications.weeklyUpcoming": true,
};

if (process.env.NODE_ENV === "test") {
  if (!testUserId) {
    throw new Error("Test user ID is required");
  }

  filter._id = testUserId;
}

const users = await User.find(filter);

      for (const user of users) {

        const { start: startDate, end: endDate } = getISTWeekRange(runDate);

        const transactions =
          await Transaction.find({
            user: user._id,

            due_date: {
              $gte: startDate,
              $lt: endDate,
            },

            status: {
              $ne: "paid",
            },
          });

        console.log(
          `${user.name}: ${transactions.length} upcoming this week`
        );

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


if (transactions.length === 0) continue;

try {
  const reservation = await reserveOrRetryEmail(
    user._id,
    "weekly_upcoming",
    weekKey,
    legacyRange,
    retryOnly
  );

  if (!reservation) {
    console.log("[weekly_upcoming] Duplicate reservation skipped");
    continue;
  }

  let accepted = false;

  try {
    const emailSent = await sendWeeklyUpcomingEmail(user, transactions);

    if (emailSent !== true) {
      throw new Error("Email acceptance not confirmed");
    }

    accepted = true;
    await markEmailSent(reservation);
    console.log(
        process.env.NODE_ENV === "test" &&
        process.env.ENABLE_TEST_EMAIL !== "true"
          ? "[weekly_upcoming] Simulated email completed"
          : "[weekly_upcoming] Email accepted by Brevo"
      );

  } catch (error) {
    if (accepted) {
      await markEmailUncertain(reservation);
      console.error("[weekly_upcoming] Acceptance status uncertain");
    } else {
      const status = await markEmailFailure(
        reservation, error
      );

      console.error("[weekly_upcoming] Email outcome:", status);
    }
  }

} catch (error) {
  console.error("[weekly_upcoming] Reservation processing failed");
}

      }

      console.log(
        `Users Found: ${users.length}`
      );

    } catch (error) {

      console.log(
        "Weekly Cron Error:",
        error.message
      );

    }
  };

module.exports = {
  runWeeklyUpcomingCron,
};