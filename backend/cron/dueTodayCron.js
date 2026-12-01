const { getISTDateKey, getDueDateRange } = require("../utils/notificationDates");

const cron = require("node-cron");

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
} = require("../utils/emailReservation");

const runDueTodayCron = async (testUserId = null, retryOnly = false) => {
  const runDate = new Date();
  try {

    console.log(
      "Running Due Today Cron..."
    );

    const filter = {
  "notifications.dueToday": true,
};

if (process.env.NODE_ENV === "test") {
  if (!testUserId) {
    throw new Error("Test user ID is required");
  }

  filter._id = testUserId;
}

const users = await User.find(filter);

    for (const user of users) {

      const { start: today, end: todayEnd } = getDueDateRange(0, 1, runDate);

      const transactions =
        await Transaction.find({
          user: user._id,

          due_date: {
            $gte: today,
            $lt: todayEnd,
          },

          status: {
            $ne: "paid",
          },
        });

      console.log(
        `${user.name}: ${transactions.length} due today`
      );

      const todayKey = getISTDateKey(runDate);


if (transactions.length === 0) continue;

try {
  const reservation = await reserveOrRetryEmail(
    user._id,
    "due_today",
    todayKey,
    null,
    retryOnly
  );

  if (!reservation) {
    console.log("[due_today] Duplicate reservation skipped");
    continue;
  }

  let accepted = false;

  try {
    const emailSent = await sendDueTodayEmail(user, transactions);

    if (emailSent !== true) {
      throw new Error("Email acceptance not confirmed");
    }

    accepted = true;
    await markEmailSent(reservation);
    console.log(
        process.env.NODE_ENV === "test" &&
        process.env.ENABLE_TEST_EMAIL !== "true"
          ? "[due_today] Simulated email completed"
          : "[due_today] Email accepted by Brevo"
      );

  } catch (error) {
    if (accepted) {
      await markEmailUncertain(reservation);
      console.error("[due_today] Acceptance status uncertain");
    } else {
      const status = await markEmailFailure(
        reservation, error
      );

      console.error("[due_today] Email outcome:", status);
    }
  }

} catch (error) {
  console.error("[due_today] Reservation processing failed");
}

    }

    console.log(
      `Users Found: ${users.length}`
    );

  } catch (error) {

    console.log(
      "Due Today Cron Error:",
      error.message
    );

  }
};

module.exports = {
  runDueTodayCron,
};