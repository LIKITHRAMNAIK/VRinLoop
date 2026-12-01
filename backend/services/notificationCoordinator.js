
const {
  runDueTodayCron,
} = require("../cron/dueTodayCron");

const {
  runDueTomorrowCron,
} = require("../cron/dueTomorrowCron");

const {
  runOverdueCron,
} = require("../cron/overdueCron");

const {
  runWeeklyUpcomingCron,
} = require("../cron/weeklyUpcomingCron");

const {
  runMonthlyStatementCron,
} = require("../cron/monthlyStatementCron");

const {
  getJobIdentity,
  acquireJob,
  completeJob,
  failJob,
} = require("../utils/notificationJobLock");

const {
  isJobEligible,
} = require("../utils/notificationSchedule");

const {
  startNotificationLease,
} = require("../utils/notificationLease");

const JOB_RUNNERS = new Map([
  ["due_today", runDueTodayCron],
  ["due_tomorrow", runDueTomorrowCron],
  ["overdue", runOverdueCron],
  ["weekly_upcoming", runWeeklyUpcomingCron],
  ["monthly_statement", runMonthlyStatementCron],
]);

const ALLOWED_SOURCES = new Set([
  "internal_cron",
  "external_scheduler",
  "startup",
]);

async function executeNotificationJob(
  type,
  source,
  { expectedPeriodKey = null } = {}
) {
  if (!JOB_RUNNERS.has(type)) {
    throw new Error("Invalid notification job type");
  }

  if (!ALLOWED_SOURCES.has(source)) {
    throw new Error("Invalid notification job source");
  }

  const runDate = new Date();
  const identity = getJobIdentity(type, runDate);

  const result = {
    type,
    source,
    periodKey: identity.periodKey,
    success: false,
    status: "pending",
  };

  // Prevent unscoped coordinator execution in tests.
  if (process.env.NODE_ENV === "test") {
    return {
      ...result,
      status: "disabled",
    };
  }

  if (process.env.ENABLE_CRON === "false") {
    return {
      ...result,
      status: "disabled",
    };
  }

  // Never execute before the scheduled IST time.
  if (
    expectedPeriodKey !== null &&
    expectedPeriodKey !== identity.periodKey
  ) {
    return {
      ...result,
      success: false,
      status: "period_changed",
    };
  }

  if (!isJobEligible(type, runDate)) {
    return {
      ...result,
      success: true,
      status: "not_due",
    };
  }

  let job = null;
  let lease = null;

  try {
    job = await acquireJob(type, source, runDate);

    if (!job) {
      return {
        ...result,
        success: true,
        status: "not_acquired",
      };
    }

    lease = startNotificationLease(job);

    const assertExecution = async () => {
      if (
        getJobIdentity(type, new Date()).id !==
        identity.id
      ) {
        return false;
      }

      if (!(await lease.assertExecution())) {
        return false;
      }

      return (
        getJobIdentity(type, new Date()).id ===
        identity.id
      );
    };

    if (!(await assertExecution())) {
      throw new Error("Notification execution interrupted");
    }

    console.log(
      "[notification_coordinator] Job started:",
      type,
      identity.periodKey,
      source
    );

    const runner = JOB_RUNNERS.get(type);

    const execution = await runner(
      null,
      false,
      {
        runDate,
        assertExecution,
      }
    );

    const validExecution =
      execution &&
      execution.type === type &&
      execution.success === true &&
      execution.interrupted === false &&
      execution.processingErrors === 0 &&
      (
        type !== "monthly_statement" ||
        execution.cleanupErrors === 0
      );

    if (!validExecution) {
      throw new Error("Notification execution incomplete");
    }

    if (!(await assertExecution())) {
      throw new Error("Notification execution interrupted");
    }

    // Stop renewal before finalizing the job.
    await lease.stop();

    if (
      lease.getState().lost ||
      getJobIdentity(type, new Date()).id !== identity.id
    ) {
      throw new Error("Notification execution interrupted");
    }

    const completed = await completeJob(job);

    if (completed !== true) {
      throw new Error("Notification completion rejected");
    }

    console.log(
      "[notification_coordinator] Job completed:",
      type,
      identity.periodKey
    );

    return {
      ...result,
      success: true,
      status: "completed",
    };

  } catch {
    console.error(
      "[notification_coordinator] Job execution incomplete:",
      type,
      identity.periodKey
    );

    if (lease) {
      await lease.stop();
    }

    if (job) {
      // A lost execution must not finalize another
      // worker's job. The database also checks ownership.
      if (lease?.getState().lost) {
        return {
          ...result,
          status: "lock_lost",
        };
      }

      try {
        const failed = await failJob(job);

        return {
          ...result,
          status: failed === true
            ? "failed"
            : "finalization_unconfirmed",
        };

      } catch {
        console.error(
          "[notification_coordinator] Job failure update failed:",
          type
        );

        return {
          ...result,
          status: "finalization_unconfirmed",
        };
      }
    }

    return {
      ...result,
      status: "execution_error",
    };

  } finally {
    if (lease) {
      await lease.stop();
    }
  }
}

module.exports = {
  executeNotificationJob,
};
