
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

const runEmailRetryCron = async (
  testUserId = null
) => {
  if (
    process.env.NODE_ENV === "test" &&
    !testUserId
  ) {
    throw new Error("Test user required");
  }

  const now = new Date();

  const result = {
    type: "email_retry",
    success: false,
    recovered: 0,
    expired: 0,
    jobsChecked: 0,
    jobsExecuted: 0,
    jobsSkipped: 0,
    jobsFailed: 0,
    jobsInterrupted: 0,
    sent: 0,
    retryable: 0,
    failed: 0,
    uncertain: 0,
    processingErrors: 0,
    cleanupErrors: 0,
  };

  const jobs = [
    {
      type: "due_today",
      date: getISTDateKey(now),
      getPeriodKey: getISTDateKey,
      run: runDueTodayCron,
    },
    {
      type: "due_tomorrow",
      date: getISTDateKey(now),
      getPeriodKey: getISTDateKey,
      run: runDueTomorrowCron,
    },
    {
      type: "overdue",
      date: getISTDateKey(now),
      getPeriodKey: getISTDateKey,
      run: runOverdueCron,
    },
    {
      type: "weekly_upcoming",
      date: getISTWeekKey(now),
      getPeriodKey: getISTWeekKey,
      run: runWeeklyUpcomingCron,
    },
    {
      type: "monthly_statement",
      date: getISTMonthKey(now),
      getPeriodKey: getISTMonthKey,
      run: runMonthlyStatementCron,
    },
  ];

  const scope = testUserId
    ? { user: testUserId }
    : {};

  console.log(
    "[email_retry] Checking reservations"
  );

  try {
    // Unknown provider acceptance must never
    // trigger an automatic duplicate delivery.

    const staleProcessingCutoff = new Date(
      now.getTime() - 30 * 60 * 1000
    );

    const recovered = await EmailLog.updateMany(
      {
        ...scope,

        type: {
          $in: jobs.map(job => job.type),
        },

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
          lastError:
            "Interrupted email attempt; acceptance unknown",
        },
      }
    );

    result.recovered =
      recovered.modifiedCount;

    if (result.recovered > 0) {
      console.log(
        "[email_retry] Interrupted reservations recovered:",
        result.recovered
      );
    }

    for (const job of jobs) {
      result.jobsChecked++;

      try {
        // Never execute a captured period
        // after its IST boundary has passed.

        if (
          job.getPeriodKey(new Date()) !==
          job.date
        ) {
          result.jobsSkipped++;
          result.jobsInterrupted++;

          console.log(
            "[email_retry] Period changed:",
            job.type
          );

          continue;
        }

        const expired = await EmailLog.updateMany(
          {
            ...scope,

            type: job.type,

            status: "retryable",

            date: {
              $lt: job.date,
            },
          },
          {
            $set: {
              status: "failed",
              nextRetryAt: null,
              lastError:
                "Notification retry period expired",
            },
          }
        );

        result.expired +=
          expired.modifiedCount;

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

          attempts: {
            $gte: 1,
            $lt: 3,
          },

          nextRetryAt: {
            $type: "date",
            $lte: new Date(),
          },
        });

        if (!eligible) {
          result.jobsSkipped++;
          continue;
        }

        if (
          job.getPeriodKey(new Date()) !==
          job.date
        ) {
          result.jobsSkipped++;
          result.jobsInterrupted++;
          continue;
        }

        console.log(
          "[email_retry] Processing:",
          job.type
        );

        result.jobsExecuted++;

        const jobResult = await job.run(
          testUserId,
          true,
          {
            runDate: now,

            assertExecution: async () =>
              job.getPeriodKey(new Date()) ===
              job.date,
          }
        );

        if (
          !jobResult ||
          jobResult.type !== job.type
        ) {
          throw new Error(
            "Invalid retry execution result"
          );
        }

        result.sent +=
          jobResult.sent ?? 0;

        result.retryable +=
          jobResult.retryable ?? 0;

        result.failed +=
          jobResult.failed ?? 0;

        result.uncertain +=
          jobResult.uncertain ?? 0;

        result.processingErrors +=
          jobResult.processingErrors ?? 0;

        result.cleanupErrors +=
          jobResult.cleanupErrors ?? 0;

        if (jobResult.interrupted) {
          result.jobsInterrupted++;
        }

        if (jobResult.success !== true) {
          result.jobsFailed++;

          console.error(
            "[email_retry] Job execution incomplete:",
            job.type
          );
        }

      } catch {
        result.jobsFailed++;
        result.processingErrors++;

        console.error(
          "[email_retry] Job execution failed:",
          job.type
        );
      }
    }

    result.success =
      result.jobsFailed === 0 &&
      result.jobsInterrupted === 0 &&
      result.processingErrors === 0 &&
      result.cleanupErrors === 0;

  } catch {
    result.processingErrors++;

    console.error(
      "[email_retry] Reservation recovery failed"
    );
  }

  console.log(
    "[email_retry] Execution summary:",
    result
  );

  console.log(
    "[email_retry] Check completed"
  );

  return result;
};

module.exports = {
  runEmailRetryCron,
};
