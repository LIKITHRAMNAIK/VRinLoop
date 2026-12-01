const EmailLog = require("../models/EmailLog");

const {
  getISTDateKey,
  getISTWeekKey,
  getISTMonthKey,
} = require("../utils/notificationDates");

const {
  runDueTodayCron,
} = require("./dueTodayCron");

const {
  runDueTomorrowCron,
} = require("./dueTomorrowCron");

const {
  runOverdueCron,
} = require("./overdueCron");

const {
  runWeeklyUpcomingCron,
} = require("./weeklyUpcomingCron");

const {
  runMonthlyStatementCron,
} = require("./monthlyStatementCron");

const runEmailRetryCron = async (testUserId = null) => {
  if (
    process.env.NODE_ENV === "test" &&
    !testUserId
  ) {
    throw new Error("Test user required");
  }

  const now = new Date();

  const jobs = [
    {
      type: "due_today",
      date: getISTDateKey(now),
      run: runDueTodayCron,
    },
    {
      type: "due_tomorrow",
      date: getISTDateKey(now),
      run: runDueTomorrowCron,
    },
    {
      type: "overdue",
      date: getISTDateKey(now),
      run: runOverdueCron,
    },
    {
      type: "weekly_upcoming",
      date: getISTWeekKey(now),
      run: runWeeklyUpcomingCron,
    },
    {
      type: "monthly_statement",
      date: getISTMonthKey(now),
      run: runMonthlyStatementCron,
    },
  ];

  const scope = testUserId
    ? { user: testUserId }
    : {};

  console.log("[email_retry] Checking reservations");

  // Interrupted requests may already have been
  // accepted by the email provider.
  // Never automatically resend these reservations.

  const staleProcessingCutoff = new Date(
    now.getTime() - 30 * 60 * 1000
  );

  const recovered = await EmailLog.updateMany(
    {
      ...scope,
      type: { $in: jobs.map(job => job.type) },
      status: "processing",
      claimedAt: {
        $type: "date",
        $lte: staleProcessingCutoff,
      },
    },
    {
      $set: {
        status: "uncertain",
        nextRetryAt: null,
        lastError: "Interrupted email attempt; acceptance unknown",
      },
    }
  );

  if (recovered.modifiedCount > 0) {
    console.log(
      "[email_retry] Interrupted reservations recovered:",
      recovered.modifiedCount
    );
  }


  for (const job of jobs) {
    try {
      const expired = await EmailLog.updateMany(
        {
          ...scope,
          type: job.type,
          status: "retryable",
          date: { $lt: job.date },
        },
        {
          $set: {
            status: "failed",
            nextRetryAt: null,
            lastError: "Notification retry period expired",
          },
        }
      );

      if (expired.modifiedCount > 0) {
        console.log(
          "[email_retry] Expired:",
          job.type,
          expired.modifiedCount
        );
      }

      const eligible = await EmailLog.exists({
        ...scope,
        type: job.type,
        date: job.date,
        status: "retryable",
        attempts: { $gte: 1, $lt: 3 },
        nextRetryAt: {
          $ne: null,
          $lte: new Date(),
        },
      });

      if (!eligible) continue;

      console.log(
        "[email_retry] Processing:",
        job.type
      );

      await job.run(testUserId, true);

    } catch (error) {
      console.error(
        "[email_retry] Job failed:",
        job.type,
        error.name
      );
    }
  }

  console.log("[email_retry] Check completed");
};

module.exports = { runEmailRetryCron };
