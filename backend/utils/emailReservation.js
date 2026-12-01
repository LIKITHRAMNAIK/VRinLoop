const EmailLog = require("../models/EmailLog");

const reserveEmail = async (userId, type, date, legacyRange = null) => {
  if (!userId || !type || !date) {
    throw new Error("Invalid email reservation");
  }

  if (legacyRange) {
    const existing = await EmailLog.exists({
      user: userId,
      type,
      date: {
        $gte: legacyRange.start,
        $lt: legacyRange.end,
      },
    });

    if (existing) return null;
  }

  try {
    return await EmailLog.create({
      user: userId,
      type,
      date,
      status: "processing",
      attempts: 1,
      claimedAt: new Date(),
      sentAt: null,
      lastError: null,
    });
  } catch (error) {
    if (error.code === 11000) {
      return null;
    }

    throw error;
  }
};

const markEmailSent = async (reservation) => {
  const result = await EmailLog.updateOne(
    {
      _id: reservation._id,
      user: reservation.user,
      type: reservation.type,
      date: reservation.date,
      attempts: reservation.attempts,
      status: "processing",
    },
    {
      $set: {
        status: "sent",
        sentAt: new Date(),
        nextRetryAt: null,
        lastError: null,
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error("Email reservation update failed");
  }
};

const markEmailUncertain = async (reservation) => {
  const result = await EmailLog.updateOne(
    {
      _id: reservation._id,
      user: reservation.user,
      type: reservation.type,
      date: reservation.date,
      attempts: reservation.attempts,
      status: "processing",
    },
    {
      $set: {
        status: "uncertain",
        lastError: "Email acceptance could not be confirmed",
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error("Email reservation update failed");
  }
};


const MAX_ATTEMPTS = 3;

const claimEmailRetry = async (userId, type, date) => {
  if (!userId || !type || !date) {
    throw new Error("Invalid retry reservation");
  }

  const now = new Date();

  return EmailLog.findOneAndUpdate(
    {
      user: userId,
      type,
      date,
      status: "retryable",
      attempts: { $gte: 1, $lt: MAX_ATTEMPTS },
      nextRetryAt: { $lte: now },
    },
    {
      $inc: { attempts: 1 },
      $set: {
        status: "processing",
        claimedAt: now,
        nextRetryAt: null,
        lastError: null,
      },
    },
    { returnDocument: "after" }
  );
};

const markEmailFailure = async (reservation, error) => {
  let status = "uncertain";
  let nextRetryAt = null;

  const attempts = Number(reservation.attempts);

  if (error?.deliveryState === "failed") {
    status = "failed";
  }

  if (
    error?.deliveryState === "retryable" &&
    error?.httpStatus === 429
  ) {
    if (attempts >= MAX_ATTEMPTS) {
      status = "failed";
    } else {
      const minimumDelay =
        attempts === 1
          ? 5 * 60 * 1000
          : 15 * 60 * 1000;

      const providerDelay =
        Number(error.retryAfterMs || 0);

      const delay = Math.max(
        minimumDelay,
        Number.isFinite(providerDelay)
          ? providerDelay
          : 0
      );

      const retryDate = new Date(Date.now() + delay);

      if (Number.isFinite(retryDate.getTime())) {
        status = "retryable";
        nextRetryAt = retryDate;
      }
    }
  }

  const result = await EmailLog.updateOne(
    {
      _id: reservation._id,
      user: reservation.user,
      type: reservation.type,
      date: reservation.date,
      attempts: reservation.attempts,
      status: "processing",
    },
    {
      $set: {
        status,
        nextRetryAt,
        lastError:
          status === "retryable"
            ? "Provider rate limit"
            : status === "failed"
              ? "Email rejected or retry limit reached"
              : "Email acceptance could not be confirmed",
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error("Email failure update rejected");
  }

  return status;
};


const hasLegacyEmail = async (
  userId, type, date, legacyRange
) => {
  if (!legacyRange) return false;

  return Boolean(await EmailLog.exists({
    user: userId,
    type,
    date: {
      $gte: legacyRange.start,
      $lt: legacyRange.end,
      $ne: date,
    },
  }));
};

const canAttemptEmail = async (
  userId, type, date,
  legacyRange = null,
  retryOnly = false
) => {
  if (await hasLegacyEmail(
    userId, type, date, legacyRange
  )) {
    return false;
  }

  const existing = await EmailLog.findOne({
    user: userId,
    type,
    date,
  }).lean();

  if (!existing) return !retryOnly;

  return (
    existing.status === "retryable" &&
    existing.attempts >= 1 &&
    existing.attempts < MAX_ATTEMPTS &&
    existing.nextRetryAt instanceof Date &&
    existing.nextRetryAt.getTime() <= Date.now()
  );
};

const reserveOrRetryEmail = async (
  userId, type, date,
  legacyRange = null,
  retryOnly = false
) => {
  if (await hasLegacyEmail(
    userId, type, date, legacyRange
  )) {
    return null;
  }

  const retry = await claimEmailRetry(
    userId, type, date
  );

  if (retry) return retry;

  if (retryOnly) return null;

  return reserveEmail(
    userId, type, date, legacyRange
  );
};


const markEmailInterrupted = async (reservation) => {
  const attempts = Number(reservation.attempts);

  const canRetry = attempts < MAX_ATTEMPTS;

  const status = canRetry
    ? "retryable"
    : "failed";

  const delay =
    attempts === 1
      ? 5 * 60 * 1000
      : 15 * 60 * 1000;

  const result = await EmailLog.updateOne(
    {
      _id: reservation._id,
      user: reservation.user,
      type: reservation.type,
      date: reservation.date,
      attempts: reservation.attempts,
      status: "processing",
    },
    {
      $set: {
        status,
        nextRetryAt: canRetry
          ? new Date(Date.now() + delay)
          : null,
        lastError: canRetry
          ? "Execution interrupted before delivery"
          : "Execution interrupted; attempt limit reached",
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error(
      "Interrupted reservation update rejected"
    );
  }

  return status;
};


module.exports = {
  canAttemptEmail,
  reserveOrRetryEmail,
  claimEmailRetry,
  markEmailFailure,
  reserveEmail,
  markEmailSent,
  markEmailUncertain,
  markEmailInterrupted,
};
