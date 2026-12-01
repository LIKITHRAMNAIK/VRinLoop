const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

let passed = 0;

function pass(name) {
  console.log(`PASS ${++passed}: ${name}`);
}

async function main() {
  const config = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  assert.ok(!config.error && config.parsed?.MONGO_URI);

  process.env.NODE_ENV = "test";
  process.env.ENABLE_CRON = "false";
  process.env.ENABLE_TEST_EMAIL = "false";

  global.fetch = async () => {
    throw new Error("External HTTP requests blocked");
  };

  const uri = new URL(process.env.MONGO_URI);

  assert.equal(uri.protocol, "mongodb+srv:");
  assert.equal(uri.username, "vrinloop_test_user");
  assert.equal(uri.pathname, "/vrinloop_test");

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
  });

  assert.equal(
    mongoose.connection.name,
    "vrinloop_test"
  );

  console.log("Isolated test database verified");
  console.log("External HTTP requests blocked");

  const Job = require("./models/NotificationJob");
  const L = require("./utils/notificationJobLock");

  assert.equal(
    await Job.countDocuments({}),
    0,
    "Test collection must be empty"
  );

  const createdIds = [];
  const now = new Date();

  async function seed(type, options = {}) {
    const periodKey =
      options.periodKey || `test-${randomUUID()}`;

    const id = `${type}:${periodKey}`;

    const record = await Job.create({
      _id: id,
      type,
      periodKey,
      source: "internal_cron",
      status: options.status || "running",
      attempts: options.attempts ?? 3,
      lockToken: randomUUID(),
      leaseUntil: new Date(
        Date.now() +
        (options.active ? 600000 : -60000)
      ),
      startedAt: new Date(Date.now() - 600000),
      completedAt:
        options.status === "completed"
          ? new Date()
          : null,
      lastError: null,
    });

    createdIds.push(id);

    return record;
  }

  const read = job => Job.findById(job._id).lean();

  const identity = job => ({
    id: job._id,
    type: job.type,
    periodKey: job.periodKey,
  });

  try {
    const exhausted = await seed("due_today", {
      periodKey:
        L.getJobIdentity("due_today", now).periodKey,
    });

    const acquired = await L.acquireJob(
      "due_today",
      "startup",
      now
    );

    assert.equal(acquired, null);
    pass("Fourth execution attempt blocked");

    const finalized = await read(exhausted);

    assert.equal(finalized.status, "failed");
    pass("Expired third-attempt job finalized");

    assert.equal(finalized.attempts, 3);
    pass("Attempt count remains unchanged");

    assert.equal(finalized.lockToken, null);
    assert.equal(finalized.leaseUntil, null);
    assert.equal(finalized.completedAt, null);
    pass("Exhausted lock fields safely cleared");

    assert.equal(
      finalized.lastError,
      "Notification job lease expired after maximum attempts"
    );

    pass("Generic failure reason recorded");

    assert.equal(
      await L.ownsJobLock(exhausted),
      false
    );

    assert.equal(
      await L.renewJobLock(exhausted),
      false
    );

    pass("Previous owner cannot renew lock");

    assert.equal(
      await L.completeJob(exhausted),
      false
    );

    assert.equal(
      await L.failJob(exhausted),
      false
    );

    pass("Previous owner cannot modify finalized job");

    const active = await seed("due_tomorrow", {
      active: true,
    });

    assert.equal(
      await L.finalizeExhaustedJobs(identity(active)),
      0
    );

    assert.equal((await read(active)).status, "running");
    assert.equal(await L.ownsJobLock(active), true);

    pass("Active third-attempt lease preserved");

    const first = await seed("overdue", {
      attempts: 1,
    });

    const second = await seed("overdue", {
      attempts: 2,
    });

    assert.equal(
      await L.finalizeExhaustedJobs(identity(first)),
      0
    );

    assert.equal((await read(first)).status, "running");
    pass("Expired first-attempt job preserved");

    assert.equal(
      await L.finalizeExhaustedJobs(identity(second)),
      0
    );

    assert.equal((await read(second)).status, "running");
    pass("Expired second-attempt job preserved");

    const completed = await seed("weekly_upcoming", {
      status: "completed",
    });

    const completedBefore = await read(completed);

    assert.equal(
      await L.finalizeExhaustedJobs(identity(completed)),
      0
    );

    assert.deepEqual(
      await read(completed),
      completedBefore
    );

    pass("Completed job remains unchanged");

    const failed = await seed("monthly_statement", {
      status: "failed",
    });

    const failedBefore = await read(failed);

    assert.equal(
      await L.finalizeExhaustedJobs(identity(failed)),
      0
    );

    assert.deepEqual(await read(failed), failedBefore);
    pass("Previously failed job remains unchanged");

    const historicalDaily = await seed("due_today", {
      periodKey: "2020-01-01",
    });

    const historicalWeekly = await seed(
      "weekly_upcoming",
      { periodKey: "2020-01-06" }
    );

    const historicalMonthly = await seed(
      "monthly_statement",
      { periodKey: "2020-01" }
    );

    assert.equal(
      await L.finalizeExhaustedJobs(
        identity(historicalDaily)
      ),
      1
    );

    assert.equal(
      (await read(historicalDaily)).status,
      "failed"
    );

    assert.equal(
      (await read(historicalWeekly)).status,
      "running"
    );

    assert.equal(
      (await read(historicalMonthly)).status,
      "running"
    );

    pass("Individual recovery affects only target job");

    assert.equal(
      await L.finalizeExhaustedJobs(),
      2
    );

    assert.equal(
      (await read(historicalWeekly)).status,
      "failed"
    );

    assert.equal(
      (await read(historicalMonthly)).status,
      "failed"
    );

    pass("Bulk recovery finalizes historical jobs");

    assert.equal((await read(active)).status, "running");
    assert.equal((await read(first)).status, "running");
    assert.equal((await read(second)).status, "running");

    assert.deepEqual(
      await read(completed),
      completedBefore
    );

    assert.deepEqual(
      await read(failed),
      failedBefore
    );

    pass("Bulk recovery preserves unrelated jobs");

    assert.equal(await L.finalizeExhaustedJobs(), 0);
    pass("Repeated bulk recovery is idempotent");

    const concurrent = await seed("overdue");

    const results = await Promise.all(
      Array.from(
        { length: 12 },
        () => L.finalizeExhaustedJobs(
          identity(concurrent)
        )
      )
    );

    assert.equal(
      results.reduce((sum, value) => sum + value, 0),
      1
    );

    assert.equal(
      (await read(concurrent)).status,
      "failed"
    );

    pass("Concurrent recovery finalizes job only once");

    await assert.rejects(
      L.finalizeExhaustedJobs({
        id: "invalid",
        type: "unknown",
        periodKey: "invalid",
      })
    );

    pass("Invalid job type rejected");

    await assert.rejects(
      L.finalizeExhaustedJobs({
        id: "incorrect-id",
        type: "due_today",
        periodKey: "2020-01-01",
      })
    );

    pass("Mismatched job identity rejected");

    assert.equal(
      await Job.countDocuments({
        _id: { $in: createdIds },
      }),
      createdIds.length
    );

    pass("Recovery does not delete job records");

    console.log(`ALL ${passed} TESTS PASSED`);

  } finally {
    const result = await Job.deleteMany({
      _id: { $in: createdIds },
    });

    console.log(
      "Temporary job records removed:",
      result.deletedCount
    );

    assert.equal(
      result.deletedCount,
      createdIds.length
    );
  }
}

main()
  .catch(error => {
    console.error(
      "TEST FAILED:",
      error.name,
      error.message
    );

    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
