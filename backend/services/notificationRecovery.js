const {
  executeNotificationJob,
} = require("./notificationCoordinator");

const {
  finalizeExhaustedJobs,
  getJobIdentity,
} = require("../utils/notificationJobLock");

const {
  getEligibleJobs,
  isJobEligible,
} = require("../utils/notificationSchedule");

let recoveryInProgress = false;

function recoveryEnabled() {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.ENABLE_CRON !== "false" &&
    process.env.ENABLE_NOTIFICATION_RECOVERY === "true"
  );
}

async function recoverMissedNotifications({
  source = "startup",
  verifyEmailReservationIndex,
} = {}) {
  if (
    source !== "startup" &&
    source !== "internal_cron"
  ) {
    throw new Error("Invalid recovery source");
  }

  if (
    typeof verifyEmailReservationIndex !== "function"
  ) {
    throw new Error("Recovery database safety gate required");
  }

  const result = {
    source,
    success: false,
    status: "pending",
    exhaustedFinalized: 0,
    eligibleJobs: 0,
    completed: 0,
    skipped: 0,
    failed: 0,
    results: [],
  };

  // Recovery is disabled unless explicitly enabled.
  if (!recoveryEnabled()) {
    result.status = "disabled";
    return result;
  }

  // Prevent overlapping recovery scans in this process.
  if (recoveryInProgress) {
    result.status = "already_running";
    return result;
  }

  recoveryInProgress = true;

  try {
    // Fail closed before accessing notification jobs.
    if (
      (await verifyEmailReservationIndex()) !== true
    ) {
      result.status = "safety_blocked";
      return result;
    }

    if (!recoveryEnabled()) {
      result.status = "disabled";
      return result;
    }

    // Finalize expired jobs with no attempts remaining.
    result.exhaustedFinalized =
      await finalizeExhaustedJobs();

    const scanDate = new Date();

    const eligibleJobs = getEligibleJobs(scanDate)
      .map(type => ({
        type,
        identity: getJobIdentity(type, scanDate),
      }));

    result.eligibleJobs = eligibleJobs.length;

    console.log(
      "[notification_recovery] Scan started:",
      source,
      "Eligible jobs:",
      result.eligibleJobs
    );

    // Execute sequentially to reduce resource usage.
    for (const candidate of eligibleJobs) {
      const { type, identity } = candidate;

      if (!recoveryEnabled()) {
        result.status = "disabled";
        return result;
      }

      // Recheck safety before each notification job.
      if (
        (await verifyEmailReservationIndex()) !== true
      ) {
        result.status = "safety_blocked";
        return result;
      }

      if (!recoveryEnabled()) {
        result.status = "disabled";
        return result;
      }

      const now = new Date();

      // Never recover an expired notification period.
      if (
        getJobIdentity(type, now).id !== identity.id ||
        !isJobEligible(type, now)
      ) {
        result.skipped++;

        result.results.push({
          type,
          status: "period_changed",
        });

        continue;
      }

      try {
        const execution =
          await executeNotificationJob(type, source, {
            expectedPeriodKey: identity.periodKey,
          });

        if (
          execution?.type === type &&
          execution.status === "period_changed"
        ) {
          result.skipped++;

          result.results.push({
            type,
            status: "period_changed",
          });

          continue;
        }

        if (
          !execution ||
          execution.type !== type ||
          execution.periodKey !== identity.periodKey
        ) {
          throw new Error("Invalid recovery result");
        }

        if (
          execution.success === true &&
          execution.status === "completed"
        ) {
          result.completed++;

          result.results.push({
            type,
            status: "completed",
          });

        } else if (
          execution.success === true &&
          (
            execution.status === "not_acquired" ||
            execution.status === "not_due"
          )
        ) {
          result.skipped++;

          result.results.push({
            type,
            status: execution.status,
          });

        } else {
          result.failed++;

          result.results.push({
            type,
            status: "incomplete",
          });
        }

      } catch {
        result.failed++;

        result.results.push({
          type,
          status: "execution_error",
        });

        console.error(
          "[notification_recovery] Job execution failed:",
          type
        );
      }
    }

    result.success = result.failed === 0;

    result.status = result.success
      ? "scan_completed"
      : "scan_incomplete";

    console.log(
      "[notification_recovery] Scan finished:",
      source,
      "Completed:",
      result.completed,
      "Skipped:",
      result.skipped,
      "Failed:",
      result.failed,
      "Exhausted finalized:",
      result.exhaustedFinalized
    );

    return result;

  } catch {
    console.error(
      "[notification_recovery] Recovery scan failed"
    );

    result.status = "recovery_error";

    return result;

  } finally {
    recoveryInProgress = false;
  }
}

module.exports = {
  recoverMissedNotifications,
};
