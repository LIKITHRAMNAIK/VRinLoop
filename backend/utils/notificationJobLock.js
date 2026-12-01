
const { randomUUID } = require("crypto");
const NotificationJob = require("../models/NotificationJob");

const {
  getISTDateKey,
  getISTWeekKey,
  getISTMonthKey,
} = require("./notificationDates");

const LEASE_MS = 5 * 60 * 1000;
const RENEW_INTERVAL_MS = 30 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const MAX_JOB_ATTEMPTS = 3;

const JOB_TYPES = new Set([
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
]);

const SOURCES = new Set([
  "internal_cron",
  "external_scheduler",
  "startup",
]);

// Generate a consistent job identity for the IST period.
function getJobIdentity(type, now = new Date()) {
  if (!JOB_TYPES.has(type)) {
    throw new Error("Invalid notification job type");
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("Invalid notification job date");
  }

  let periodKey;

  if (type === "weekly_upcoming") {
    periodKey = getISTWeekKey(now);
  } else if (type === "monthly_statement") {
    periodKey = getISTMonthKey(now);
  } else {
    periodKey = getISTDateKey(now);
  }

  return {
    id: `${type}:${periodKey}`,
    type,
    periodKey,
  };
}

// Finalize exhausted jobs without granting another attempt.
async function finalizeExhaustedJobs(identity = null) {
  const now = new Date();

  const filter = {
    type: {
      $in: [...JOB_TYPES],
    },
    status: "running",
    attempts: {
      $gte: MAX_JOB_ATTEMPTS,
    },
    leaseUntil: {
      $type: "date",
      $lte: now,
    },
  };

  // Restrict recovery to one job when an identity is supplied.
  if (identity !== null) {
    if (
      !JOB_TYPES.has(identity.type) ||
      typeof identity.periodKey !== "string" ||
      !identity.periodKey ||
      identity.id !==
        `${identity.type}:${identity.periodKey}`
    ) {
      throw new Error("Invalid exhausted job identity");
    }

    filter._id = identity.id;
    filter.type = identity.type;
    filter.periodKey = identity.periodKey;
  }

  const result = await NotificationJob.updateMany(
    filter,
    {
      $set: {
        status: "failed",
        lockToken: null,
        leaseUntil: null,
        completedAt: null,
        lastError:
          "Notification job lease expired after maximum attempts",
      },
    },
    {
      runValidators: true,
    }
  );

  return result.modifiedCount;
}

// Atomically acquire a new or recoverable job.
async function acquireJob(type, source, runDate = new Date()) {
  if (!SOURCES.has(source)) {
    throw new Error("Invalid notification job source");
  }

  const identity = getJobIdentity(type, runDate);
  const now = new Date();
  const lockToken = randomUUID();

  if (getJobIdentity(type, now).id !== identity.id) {
    return null;
  }

  const leaseUntil = new Date(now.getTime() + LEASE_MS);

  // First attempt: create a unique job record.
  try {
    return await NotificationJob.create({
      _id: identity.id,
      type: identity.type,
      periodKey: identity.periodKey,
      status: "running",
      source,
      attempts: 1,
      lockToken,
      leaseUntil,
      startedAt: now,
      completedAt: null,
      lastError: null,
    });
  } catch (error) {
    if (error.code !== 11000) {
      throw error;
    }
  }

  // Finalize an expired job that has exhausted all attempts.
  await finalizeExhaustedJobs(identity);

  // Existing job: reclaim only an expired or retryable job.
  const retryCutoff = new Date(
    now.getTime() - RETRY_DELAY_MS
  );

  return NotificationJob.findOneAndUpdate(
    {
      _id: identity.id,
      type: identity.type,
      periodKey: identity.periodKey,
      attempts: {
        $gte: 1,
        $lt: MAX_JOB_ATTEMPTS,
      },
      $or: [
        {
          status: "running",
          leaseUntil: {
            $type: "date",
            $lte: now,
          },
        },
        {
          status: "failed",
          updatedAt: {
            $lte: retryCutoff,
          },
        },
      ],
    },
    {
      $inc: {
        attempts: 1,
      },
      $set: {
        status: "running",
        source,
        lockToken,
        leaseUntil,
        startedAt: now,
        completedAt: null,
        lastError: null,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );
}

// Only the current execution owner may update its lock.
function activeLockFilter(job, now = new Date()) {
  if (!job?._id || !job.lockToken) {
    throw new Error("Invalid notification job lock");
  }

  return {
    _id: job._id,
    lockToken: job.lockToken,
    attempts: job.attempts,
    status: "running",
    leaseUntil: {
      $gt: now,
    },
  };
}

// Verify that the execution still owns a valid lease.
async function ownsJobLock(job) {
  return Boolean(
    await NotificationJob.exists(
      activeLockFilter(job)
    )
  );
}

// Renew an active lease.
async function renewJobLock(job) {
  const now = new Date();

  const result = await NotificationJob.updateOne(
    activeLockFilter(job, now),
    {
      $set: {
        leaseUntil: new Date(
          now.getTime() + LEASE_MS
        ),
      },
    }
  );

  return result.matchedCount === 1;
}

// Mark successful job execution.
async function completeJob(job) {
  const now = new Date();

  const result = await NotificationJob.updateOne(
    activeLockFilter(job, now),
    {
      $set: {
        status: "completed",
        completedAt: now,
        lockToken: null,
        leaseUntil: null,
        lastError: null,
      },
    }
  );

  return result.modifiedCount === 1;
}

// Record execution failure without exposing sensitive details.
async function failJob(job) {
  const now = new Date();

  const result = await NotificationJob.updateOne(
    activeLockFilter(job, now),
    {
      $set: {
        status: "failed",
        lockToken: null,
        leaseUntil: null,
        completedAt: null,
        lastError: "Notification job execution failed",
      },
    }
  );

  return result.modifiedCount === 1;
}

module.exports = {
  getJobIdentity,
  acquireJob,
  finalizeExhaustedJobs,
  ownsJobLock,
  renewJobLock,
  completeJob,
  failJob,
  LEASE_MS,
  RENEW_INTERVAL_MS,
  RETRY_DELAY_MS,
  MAX_JOB_ATTEMPTS,
};
