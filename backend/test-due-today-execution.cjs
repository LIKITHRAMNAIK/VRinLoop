
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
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

  const User = require("./models/User");
  const Transaction = require("./models/Transaction");
  const EmailLog = require("./models/EmailLog");

  const {
    getDueDateRange,
    getISTDateKey,
  } = require("./utils/notificationDates");

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(index =>
    index.name === "unique_user_email_type_date" &&
    index.unique === true &&
    JSON.stringify(index.key) ===
      JSON.stringify({ user: 1, type: 1, date: 1 })
  ));

  const userId = new mongoose.Types.ObjectId();
  const tag = crypto.randomUUID();
  const email = `execution-${tag}@example.com`;

  const logFilter = {
    user: userId,
    type: "due_today",
  };

  let emailRequests = 0;
  let passed = 0;

  // Block real HTTP requests.
  global.fetch = async () => {
    throw new Error("Real HTTP request blocked");
  };

  // Mock email delivery before loading the cron.
  const notificationService = require(
    "./services/notificationService"
  );

  notificationService.sendDueTodayEmail = async (
    user,
    transactions
  ) => {
    assert.equal(String(user._id), String(userId));
    assert.equal(user.email, email);

    for (const transaction of transactions) {
      assert.equal(
        String(transaction.user),
        String(userId)
      );
    }

    emailRequests++;
    return true;
  };

  const { runDueTodayCron } = require(
    "./cron/dueTodayCron"
  );

  function pass(message) {
    passed++;
    console.log(`PASS ${passed}: ${message}`);
  }

  async function clearTestLogs() {
    await EmailLog.deleteMany(logFilter);
    emailRequests = 0;
  }

  try {
    await User.create({
      _id: userId,
      email,
      name: "EXECUTION-" + tag,
      phone: "0000000000",
      password: crypto.randomBytes(64).toString("hex"),
      notifications: {
        dueToday: true,
      },
    });

    await Transaction.create({
      user: userId,
      person_name: "TEST-" + tag,
      transaction_type: "normal",
      type: "incoming",
      principal_amount: 1000,
      base_interest: 0,
      remaining_balance: 1000,
      start_date: getDueDateRange(-10, 1).start,
      due_date: getDueDateRange(0, 1).start,
      status: "pending",
    });

    // 1. Missing test user.
    let result = await runDueTodayCron();

    assert.equal(result.success, false);
    assert.equal(emailRequests, 0);

    pass("Missing test user blocked");

    // 2. Lock unavailable at startup.
    result = await runDueTodayCron(
      String(userId),
      false,
      {
        assertExecution: async () => false,
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.interrupted, true);
    assert.equal(emailRequests, 0);
    assert.equal(
      await EmailLog.countDocuments(logFilter),
      0
    );

    pass("Execution blocked without valid lock");

    // 3. Lock lost immediately before reservation.
    let checks = 0;

    result = await runDueTodayCron(
      String(userId),
      false,
      {
        assertExecution: async () => ++checks < 3,
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.interrupted, true);
    assert.equal(emailRequests, 0);
    assert.equal(
      await EmailLog.countDocuments(logFilter),
      0
    );

    pass("Lock loss before reservation handled");

    // 4. Lock lost after reservation, before email.
    checks = 0;

    result = await runDueTodayCron(
      String(userId),
      false,
      {
        assertExecution: async () => ++checks < 4,
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.interrupted, true);
    assert.equal(result.retryable, 1);
    assert.equal(emailRequests, 0);

    let log = await EmailLog.findOne(logFilter);

    assert.ok(log);
    assert.equal(log.status, "retryable");
    assert.equal(log.attempts, 1);
    assert.equal(
      log.lastError,
      "Execution interrupted before delivery"
    );

    pass("Lock loss after reservation safely recorded");

    // 5. Early retry must not send.
    result = await runDueTodayCron(
      String(userId),
      true,
      {
        assertExecution: async () => true,
      }
    );

    assert.equal(result.success, true);
    assert.equal(emailRequests, 0);

    pass("Interrupted reservation respects retry delay");

    // 6. Allow retry for this temporary record.
    await EmailLog.updateOne(
      {
        ...logFilter,
        _id: log._id,
        status: "retryable",
        attempts: 1,
      },
      {
        $set: {
          nextRetryAt: new Date(Date.now() - 1000),
        },
      }
    );

    result = await runDueTodayCron(
      String(userId),
      true,
      {
        assertExecution: async () => true,
      }
    );

    assert.equal(result.success, true);
    assert.equal(result.sent, 1);
    assert.equal(emailRequests, 1);

    log = await EmailLog.findOne(logFilter);

    assert.equal(log.status, "sent");
    assert.equal(log.attempts, 2);

    pass("Interrupted email successfully recovered");

    // 7. Completed email must not be repeated.
    result = await runDueTodayCron(
      String(userId),
      false,
      {
        assertExecution: async () => true,
      }
    );

    assert.equal(result.success, true);
    assert.equal(result.sent, 0);
    assert.equal(emailRequests, 1);

    pass("Recovered email duplicate blocked");

    await clearTestLogs();

    // 8. Previous IST period must not execute.
    const yesterday = new Date(
      Date.now() - 24 * 60 * 60 * 1000
    );

    assert.notEqual(
      getISTDateKey(yesterday),
      getISTDateKey()
    );

    result = await runDueTodayCron(
      String(userId),
      false,
      {
        runDate: yesterday,
        assertExecution: async () => true,
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.interrupted, true);
    assert.equal(emailRequests, 0);
    assert.equal(
      await EmailLog.countDocuments(logFilter),
      0
    );

    pass("Expired IST execution period blocked");

    // 9. Simulate database query failure.
    const originalFind = Transaction.find;

    try {
      Transaction.find = async () => {
        throw new Error("Simulated database failure");
      };

      result = await runDueTodayCron(
        String(userId),
        false,
        {
          assertExecution: async () => true,
        }
      );

      assert.equal(result.success, false);
      assert.ok(result.processingErrors > 0);
      assert.equal(emailRequests, 0);

      pass("Database failure correctly reported");

    } finally {
      Transaction.find = originalFind;
    }

    // 10. Normal execution after failure.
    result = await runDueTodayCron(
      String(userId),
      false,
      {
        assertExecution: async () => true,
      }
    );

    assert.equal(result.success, true);
    assert.equal(result.sent, 1);
    assert.equal(result.processingErrors, 0);
    assert.equal(emailRequests, 1);

    pass("Normal execution works after recovery");

    console.log(`\nALL ${passed} TESTS PASSED`);

  } finally {
    const logs = await EmailLog.deleteMany({
      user: userId,
    });

    const transactions = await Transaction.deleteMany({
      user: userId,
    });

    const users = await User.deleteMany({
      _id: userId,
    });

    console.log(
      "Temporary logs removed:",
      logs.deletedCount
    );

    console.log(
      "Temporary transactions removed:",
      transactions.deletedCount
    );

    console.log(
      "Temporary users removed:",
      users.deletedCount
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
