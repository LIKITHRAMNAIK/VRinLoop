const { getISTDateKey, getDueDateRange } = require("../utils/notificationDates");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const {
  sendOverdueEmail,
} = require("../services/notificationService");


const {
  reserveOrRetryEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
} = require("../utils/emailReservation");

const runOverdueCron = async (testUserId = null, retryOnly = false) => {
  const runDate = new Date();
  try {

    console.log(
      "Running Overdue Cron..."
    );

    const filter = {
  "notifications.overdueReminder": true,
};

if (process.env.NODE_ENV === "test") {
  if (!testUserId) {
    throw new Error("Test user ID is required");
  }

  filter._id = testUserId;
}

const users = await User.find(filter);

    const { start: today } = getDueDateRange(0, 1, runDate);

    for (const user of users) {

      const transactions =
        await Transaction.find({
          user: user._id,

          due_date: {
            $lt: today,
          },

          status: {
            $ne: "paid",
          },
        });

      console.log(
        `${user.name}: ${transactions.length} overdue`
      );

      const todayKey = getISTDateKey(runDate);


if (transactions.length === 0) continue;

try {
  const reservation = await reserveOrRetryEmail(
    user._id,
    "overdue",
    todayKey,
    null,
    retryOnly
  );

  if (!reservation) {
    console.log("[overdue] Duplicate reservation skipped");
    continue;
  }

  let accepted = false;

  try {
    const emailSent = await sendOverdueEmail(user, transactions);

    if (emailSent !== true) {
      throw new Error("Email acceptance not confirmed");
    }

    accepted = true;
    await markEmailSent(reservation);
    console.log(
        process.env.NODE_ENV === "test" &&
        process.env.ENABLE_TEST_EMAIL !== "true"
          ? "[overdue] Simulated email completed"
          : "[overdue] Email accepted by Brevo"
      );

  } catch (error) {
    if (accepted) {
      await markEmailUncertain(reservation);
      console.error("[overdue] Acceptance status uncertain");
    } else {
      const status = await markEmailFailure(
        reservation, error
      );

      console.error("[overdue] Email outcome:", status);
    }
  }

} catch (error) {
  console.error("[overdue] Reservation processing failed");
}

    }

    console.log(
      `Users Found: ${users.length}`
    );

  } catch (error) {

    console.log(
      "Overdue Cron Error:",
      error.message
    );

  }
};

module.exports = {
  runOverdueCron,
};