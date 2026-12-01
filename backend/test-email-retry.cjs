const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const path = require("path");
const crypto = require("crypto");

async function main() {
  process.env.NODE_ENV = "test";

  const result = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  process.env.NODE_ENV = "test";
  process.env.ENABLE_TEST_EMAIL = "false";
  delete process.env.TEST_EMAIL_RECIPIENT;

  if (result.error || !result.parsed?.MONGO_URI) {
    throw new Error("Test configuration missing");
  }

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
    reserveEmail,
    claimEmailRetry,
    markEmailFailure,
    markEmailSent,
  } = require("./utils/emailReservation");

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(index =>
    index.name === "unique_user_email_type_date" &&
    index.unique === true &&
    JSON.stringify(index.key) ===
      JSON.stringify({ user: 1, type: 1, date: 1 })
  ));

  console.log("Test database and unique index verified.");

  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  const type = "retry_test_" + crypto.randomUUID();
  const date = "2026-12-01";

  const rateLimit = {
    deliveryState: "retryable",
    httpStatus: 429,
  };

  let passed = 0;

  function pass(name) {
    passed++;
    console.log("PASS " + passed + ": " + name);
  }

  async function read(reservation) {
    return EmailLog.findOne({
      _id: reservation._id,
      user: reservation.user,
      type,
      date: reservation.date,
    });
  }

  async function makeRetryDue(reservation) {
    const updated = await EmailLog.updateOne(
      {
        _id: reservation._id,
        user: reservation.user,
        type,
        date: reservation.date,
        status: "retryable",
        attempts: reservation.attempts,
      },
      {
        $set: {
          nextRetryAt: new Date(Date.now() - 1000),
        },
      }
    );

    assert.equal(updated.modifiedCount, 1);
  }

  try {
    // TEST 1: Initial reservation

    const first = await reserveEmail(
      userA, type, date
    );

    assert.ok(first);
    assert.equal(first.status, "processing");
    assert.equal(first.attempts, 1);

    pass("Initial reservation");

    // TEST 2: First rate-limit failure

    const firstFailureTime = Date.now();

    assert.equal(
      await markEmailFailure(first, rateLimit),
      "retryable"
    );

    const firstRetry = await read(first);

    assert.equal(firstRetry.status, "retryable");

    assert.ok(
      firstRetry.nextRetryAt.getTime() >=
      firstFailureTime + 5 * 60 * 1000
    );

    pass("First retry scheduled after five minutes");

    // TEST 3: Early retry blocked

    assert.equal(
      await claimEmailRetry(userA, type, date),
      null
    );

    pass("Retry blocked before scheduled time");

    // TEST 4: Provider waiting time

    const providerDate = "2026-12-02";

    const providerReservation = await reserveEmail(
      userA, type, providerDate
    );

    const providerStart = Date.now();

    await markEmailFailure(providerReservation, {
      ...rateLimit,
      retryAfterMs: 30 * 60 * 1000,
    });

    const providerRecord = await read(
      providerReservation
    );

    assert.ok(
      providerRecord.nextRetryAt.getTime() >=
      providerStart + 30 * 60 * 1000
    );

    assert.equal(
      await claimEmailRetry(
        userA, type, providerDate
      ),
      null
    );

    pass("Longer provider waiting time respected");

    // TEST 5: Concurrent retry claims

    await makeRetryDue(first);

    const claims = await Promise.all(
      Array.from({ length: 10 }, () =>
        claimEmailRetry(userA, type, date)
      )
    );

    const successful = claims.filter(Boolean);

    assert.equal(successful.length, 1);
    assert.equal(claims.filter(x => !x).length, 9);

    const second = successful[0];

    assert.equal(second.attempts, 2);
    assert.equal(second.status, "processing");

    pass("Only one of ten concurrent retries allowed");

    // TEST 6: Second rate-limit failure

    const secondFailureTime = Date.now();

    await markEmailFailure(second, rateLimit);

    const secondRetry = await read(second);

    assert.equal(secondRetry.status, "retryable");

    assert.ok(
      secondRetry.nextRetryAt.getTime() >=
      secondFailureTime + 15 * 60 * 1000
    );

    pass("Second retry scheduled after fifteen minutes");

    // TEST 7: Maximum three attempts

    await makeRetryDue(second);

    const third = await claimEmailRetry(
      userA, type, date
    );

    assert.ok(third);
    assert.equal(third.attempts, 3);

    assert.equal(
      await markEmailFailure(third, rateLimit),
      "failed"
    );

    const exhausted = await read(third);

    assert.equal(exhausted.status, "failed");
    assert.equal(exhausted.attempts, 3);
    assert.equal(exhausted.nextRetryAt, null);

    assert.equal(
      await claimEmailRetry(userA, type, date),
      null
    );

    pass("Maximum three attempts enforced");

    // TEST 8: Permanent failure

    const permanent = await reserveEmail(
      userA, type, "2026-12-03"
    );

    await markEmailFailure(permanent, {
      deliveryState: "failed",
      httpStatus: 401,
    });

    assert.equal(
      (await read(permanent)).status,
      "failed"
    );

    assert.equal(
      await claimEmailRetry(
        userA, type, permanent.date
      ),
      null
    );

    pass("Permanent failure cannot be retried");

    // TEST 9: Uncertain delivery

    const uncertain = await reserveEmail(
      userA, type, "2026-12-04"
    );

    await markEmailFailure(uncertain, {
      deliveryState: "uncertain",
      httpStatus: 500,
    });

    assert.equal(
      (await read(uncertain)).status,
      "uncertain"
    );

    assert.equal(
      await claimEmailRetry(
        userA, type, uncertain.date
      ),
      null
    );

    pass("Uncertain delivery cannot be retried");

    // TEST 10: Cross-account isolation

    const isolated = await reserveEmail(
      userA, type, "2026-12-05"
    );

    await assert.rejects(() =>
      markEmailFailure({
        _id: isolated._id,
        user: userB,
        type,
        date: isolated.date,
        attempts: isolated.attempts,
      }, rateLimit)
    );

    assert.equal(
      (await read(isolated)).status,
      "processing"
    );

    await markEmailFailure(isolated, rateLimit);
    await makeRetryDue(isolated);

    assert.equal(
      await claimEmailRetry(
        userB, type, isolated.date
      ),
      null
    );

    const separate = await reserveEmail(
      userB, type, isolated.date
    );

    assert.ok(separate);
    assert.equal(separate.attempts, 1);

    pass("Cross-account retry and update blocked");

    // TEST 11: Outdated reservation protection

    const current = await claimEmailRetry(
      userA, type, isolated.date
    );

    assert.ok(current);
    assert.equal(current.attempts, 2);

    await assert.rejects(() =>
      markEmailSent(isolated)
    );

    await assert.rejects(() =>
      markEmailFailure(isolated, rateLimit)
    );

    const unchanged = await read(current);

    assert.equal(unchanged.status, "processing");
    assert.equal(unchanged.attempts, 2);

    pass("Outdated reservation updates blocked");

    // TEST 12: Successful retry

    await markEmailSent(current);

    const completed = await read(current);

    assert.equal(completed.status, "sent");
    assert.equal(completed.attempts, 2);
    assert.equal(completed.nextRetryAt, null);
    assert.ok(completed.sentAt);

    assert.equal(
      await claimEmailRetry(
        userA, type, current.date
      ),
      null
    );

    assert.equal(
      await reserveEmail(
        userA, type, current.date
      ),
      null
    );

    pass("Successful retry recorded without duplicate resend");

    console.log("ALL " + passed + " TESTS PASSED");

  } finally {
    const cleanup = await EmailLog.deleteMany({
      user: { $in: [userA, userB] },
      type,
      date: {
        $in: [
          "2026-12-01",
          "2026-12-02",
          "2026-12-03",
          "2026-12-04",
          "2026-12-05",
        ],
      },
    });

    console.log(
      "Temporary test logs removed:",
      cleanup.deletedCount
    );
  }
}

main()
  .catch(error => {
    console.error(
      "TEST FAILED:",
      error.name,
      error.name === "AssertionError"
        ? error.message
        : "Check test configuration or implementation"
    );

    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
