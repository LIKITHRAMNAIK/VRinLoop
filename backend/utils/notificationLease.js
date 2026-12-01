
const {
  ownsJobLock,
  renewJobLock,
  RENEW_INTERVAL_MS,
} = require("./notificationJobLock");

function startNotificationLease(job) {
  if (
    !job?._id ||
    !job.lockToken ||
    !Number.isInteger(job.attempts) ||
    job.attempts < 1
  ) {
    throw new Error("Invalid notification job lease");
  }

  // Preserve the original execution identity.
  const lock = Object.freeze({
    _id: job._id,
    lockToken: job.lockToken,
    attempts: job.attempts,
  });

  let timer = null;
  let inFlight = null;
  let stopped = false;
  let lost = false;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function markLost() {
    lost = true;
    clearTimer();
  }

  function scheduleRenewal() {
    if (stopped || lost || timer !== null) {
      return;
    }

    timer = setTimeout(() => {
      timer = null;
      void renew();
    }, RENEW_INTERVAL_MS);

    // The renewal timer alone must not keep Node.js alive.
    timer.unref?.();
  }

  async function renew() {
    if (stopped || lost) {
      return false;
    }

    // Prevent overlapping renewal requests.
    if (inFlight) {
      return inFlight;
    }

    clearTimer();

    const operation = Promise.resolve().then(async () => {
      try {
        if (stopped || lost) {
          return false;
        }

        const renewed = await renewJobLock(lock);

        if (renewed !== true) {
          markLost();

          console.warn(
            "[notification_lease] Lock renewal rejected"
          );

          return false;
        }

        return !stopped && !lost;

      } catch {
        markLost();

        console.error(
          "[notification_lease] Lock renewal failed"
        );

        return false;
      }
    });

    inFlight = operation;

    try {
      return await operation;
    } finally {
      if (inFlight === operation) {
        inFlight = null;
      }

      if (!stopped && !lost) {
        scheduleRenewal();
      }
    }
  }

  // Verify ownership before sensitive execution steps.
  async function assertExecution() {
    if (stopped || lost) {
      return false;
    }

    try {
      const owned = await ownsJobLock(lock);

      if (owned !== true) {
        markLost();
        return false;
      }

      // Recheck local state after asynchronous verification.
      return !stopped && !lost;

    } catch {
      markLost();

      console.error(
        "[notification_lease] Ownership verification failed"
      );

      return false;
    }
  }

  // Stop permanently and wait for any active renewal.
  async function stop() {
    stopped = true;

    clearTimer();

    if (inFlight) {
      await inFlight;
    }
  }

  function getState() {
    return {
      stopped,
      lost,
      renewing: inFlight !== null,
      scheduled: timer !== null,
    };
  }

  scheduleRenewal();

  return Object.freeze({
    assertExecution,
    renewNow: renew,
    stop,
    getState,
  });
}

module.exports = {
  startNotificationLease,
};
