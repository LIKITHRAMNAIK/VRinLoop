const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const path = require("path");

async function main() {
  const config = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  assert.ok(!config.error && config.parsed?.MONGO_URI);

  process.env.NODE_ENV = "test";
  process.env.ENABLE_TEST_EMAIL = "false";
  delete process.env.TEST_EMAIL_RECIPIENT;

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

  const EmailLog = require("./models/EmailLog");

  const {
    getISTDateKey,
    getISTWeekKey,
    getISTMonthKey,
  } = require("./utils/notificationDates");

  const { runEmailRetryCron } =
    require("./cron/emailRetryCron");

  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  const now = new Date();
  const today = getISTDateKey(now);
  const week = getISTWeekKey(now);
  const month = getISTMonthKey(now);

  const yesterday = getISTDateKey(
    new Date(now.getTime() - 86400000)
  );

  const previousWeek = getISTWeekKey(
    new Date(now.getTime() - 7 * 86400000)
  );

  const previousMonth = new Date(
    month + "-01T00:00:00.000Z"
  );

  previousMonth.setUTCMonth(
    previousMonth.getUTCMonth() - 1
  );

  const oldMonth =
    previousMonth.toISOString().slice(0, 7);

  const stale = new Date(
    now.getTime() - 40 * 60 * 1000
  );

  const recent = new Date(
    now.getTime() - 5 * 60 * 1000
  );

  const future = new Date(
    now.getTime() + 60 * 60 * 1000
  );

  const past = new Date(
    now.getTime() - 60000
  );

  let passed = 0;

  function pass(name) {
    passed++;
    console.log("PASS " + passed + ": " + name);
  }

  async function create(user, type, date, status, extra = {}) {
    return EmailLog.create({
      user,
      type,
      date,
      status,
      attempts: 1,
      claimedAt: recent,
      ...extra,
    });
  }

  async function verify(record, status) {
    const current = await EmailLog.findOne({
      _id: record._id,
      user: record.user,
    });

    assert.ok(current);
    assert.equal(current.status, status);

    return current;
  }

  global.fetch = async () => {
    throw new Error("Unexpected network request");
  };

  try {
    const dailyExpired = await create(
      userA, "due_today", yesterday, "retryable",
      {nextRetryAt: past}
    );

    const weeklyExpired = await create(
      userA, "weekly_upcoming", previousWeek,
      "retryable", {nextRetryAt: past}
    );

    const monthlyExpired = await create(
      userA, "monthly_statement", oldMonth,
      "retryable", {nextRetryAt: past}
    );

    const interrupted = await create(
      userA, "due_today", today, "processing",
      {claimedAt: stale}
    );

    const active = await create(
      userA, "due_tomorrow", today, "processing"
    );

    const waiting = await create(
      userA, "overdue", today, "retryable",
      {nextRetryAt: future}
    );

    const sent = await create(
      userA, "weekly_upcoming", week, "sent",
      {sentAt: recent}
    );

    const uncertain = await create(
      userA, "monthly_statement", month,
      "uncertain"
    );

    const otherAccount = await create(
      userB, "due_today", yesterday, "retryable",
      {nextRetryAt: past}
    );

    await assert.rejects(
      () => runEmailRetryCron(),
      /Test user required/
    );

    pass("Unscoped test scheduler blocked");

    await runEmailRetryCron(String(userA));

    const daily = await verify(dailyExpired, "failed");
    assert.equal(daily.nextRetryAt, null);
    pass("Expired daily retry closed");

    const weekly = await verify(weeklyExpired, "failed");
    assert.equal(weekly.nextRetryAt, null);
    pass("Expired weekly retry closed");

    const monthly = await verify(monthlyExpired, "failed");
    assert.equal(monthly.nextRetryAt, null);
    pass("Expired monthly retry closed");

    const recovered = await verify(
      interrupted, "uncertain"
    );

    assert.equal(recovered.nextRetryAt, null);
    pass("Interrupted reservation marked uncertain");

    await verify(active, "processing");
    pass("Recent processing reservation preserved");

    await verify(waiting, "retryable");
    pass("Future retry waiting period preserved");

    await verify(sent, "sent");
    pass("Sent reservation preserved");

    await verify(uncertain, "uncertain");
    pass("Uncertain reservation preserved");

    await verify(otherAccount, "retryable");
    pass("Other account records untouched");

    const before = await EmailLog.find({
      user: userA,
    }).sort({_id: 1}).lean();

    await runEmailRetryCron(String(userA));

    const after = await EmailLog.find({
      user: userA,
    }).sort({_id: 1}).lean();

    assert.deepEqual(after, before);

    pass("Repeated recovery produces no additional changes");

    console.log("ALL " + passed + " TESTS PASSED");

  } finally {
    const cleanup = await EmailLog.deleteMany({
      user: {$in: [userA, userB]},
    });

    console.log(
      "Temporary logs removed:",
      cleanup.deletedCount
    );
  }
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error.name);

    if (error.name === "AssertionError") {
      console.error(error.message);
    }

    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
