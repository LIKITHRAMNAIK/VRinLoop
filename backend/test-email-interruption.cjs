
const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const path = require("path");

async function main() {
  const config = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  assert.ok(
    !config.error && config.parsed?.MONGO_URI
  );

  process.env.NODE_ENV = "test";
  process.env.ENABLE_CRON = "false";
  process.env.ENABLE_TEST_EMAIL = "false";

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

  console.log("Isolated database verified.");

  const EmailLog = require("./models/EmailLog");

  const {
    reserveEmail,
    claimEmailRetry,
    markEmailInterrupted,
    markEmailSent,
    markEmailUncertain,
  } = require("./utils/emailReservation");

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(index =>
    index.name === "unique_user_email_type_date" &&
    index.unique === true &&
    JSON.stringify(index.key) ===
      JSON.stringify({ user: 1, type: 1, date: 1 })
  ));

  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  const type =
    "interruption_test_" + crypto.randomUUID();

  const date = "2026-12-01";

  let passed = 0;

  function pass(message) {
    passed++;
    console.log(`PASS ${passed}: ${message}`);
  }

  async function makeRetryEligible(reservation) {
    const result = await EmailLog.updateOne(
      {
        _id: reservation._id,
        user: userA,
        type,
        date,
        status: "retryable",
        attempts: reservation.attempts,
      },
      {
        $set: {
          nextRetryAt: new Date(Date.now() - 1000),
        },
      }
    );

    assert.equal(result.modifiedCount, 1);
  }

  try {
    const first = await reserveEmail(
      userA, type, date
    );

    assert.ok(first);
    assert.equal(first.attempts, 1);

    pass("Initial reservation created");

    // Cross-account modification must fail.
    await assert.rejects(() =>
      markEmailInterrupted({
        _id: first._id,
        user: userB,
        type,
        date,
        attempts: first.attempts,
      })
    );

    pass("Cross-account interruption blocked");

    // First interruption.
    const firstTime = Date.now();

    assert.equal(
      await markEmailInterrupted(first),
      "retryable"
    );

    let log = await EmailLog.findById(first._id);

    assert.equal(log.status, "retryable");

    assert.equal(
      log.lastError,
      "Execution interrupted before delivery"
    );

    pass("First interruption safely recorded");

    assert.ok(
      log.nextRetryAt.getTime() >=
        firstTime + 5 * 60 * 1000
    );

    pass("Five-minute retry delay enforced");

    // Repeated update using old reservation.
    await assert.rejects(() =>
      markEmailInterrupted(first)
    );

    pass("Repeated interruption update blocked");

    assert.equal(
      await claimEmailRetry(userA, type, date),
      null
    );

    pass("Early retry blocked");

    await makeRetryEligible(first);

    const second = await claimEmailRetry(
      userA, type, date
    );

    assert.ok(second);
    assert.equal(second.attempts, 2);

    pass("Second attempt successfully claimed");

    await assert.rejects(() =>
      markEmailInterrupted(first)
    );

    pass("Stale reservation update blocked");

    // Second interruption.
    const secondTime = Date.now();

    assert.equal(
      await markEmailInterrupted(second),
      "retryable"
    );

    log = await EmailLog.findById(second._id);

    assert.equal(log.status, "retryable");

    assert.ok(
      log.nextRetryAt.getTime() >=
        secondTime + 15 * 60 * 1000
    );

    pass("Fifteen-minute retry delay enforced");

    await makeRetryEligible(second);

    const third = await claimEmailRetry(
      userA, type, date
    );

    assert.ok(third);
    assert.equal(third.attempts, 3);

    pass("Third attempt successfully claimed");

    // Third interruption must stop further retries.
    assert.equal(
      await markEmailInterrupted(third),
      "failed"
    );

    log = await EmailLog.findById(third._id);

    assert.equal(log.status, "failed");
    assert.equal(log.nextRetryAt, null);

    pass("Third interruption marked failed");

    assert.equal(
      await claimEmailRetry(userA, type, date),
      null
    );

    assert.equal(
      await reserveEmail(userA, type, date),
      null
    );

    pass("Fourth attempt and duplicate blocked");

    // Sent reservations cannot be interrupted.
    const sent = await reserveEmail(
      userB, type, date
    );

    await markEmailSent(sent);

    await assert.rejects(() =>
      markEmailInterrupted(sent)
    );

    log = await EmailLog.findById(sent._id);

    assert.equal(log.status, "sent");

    pass("Sent reservation protected");

    // Uncertain reservations cannot be interrupted.
    const uncertain = await reserveEmail(
      userB, type, "2026-12-02"
    );

    await markEmailUncertain(uncertain);

    await assert.rejects(() =>
      markEmailInterrupted(uncertain)
    );

    log = await EmailLog.findById(uncertain._id);

    assert.equal(log.status, "uncertain");

    pass("Uncertain reservation protected");

    assert.equal(
      await claimEmailRetry(
        userB, type, "2026-12-02"
      ),
      null
    );

    pass("Uncertain email cannot be retried");

    console.log(`\nALL ${passed} TESTS PASSED`);

  } finally {
    const cleanup = await EmailLog.deleteMany({
      user: { $in: [userA, userB] },
      type,
    });

    console.log(
      "Temporary test logs removed:",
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
