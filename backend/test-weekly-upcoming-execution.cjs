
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
    getISTWeekKey,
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
    type: "weekly_upcoming",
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

  notificationService.sendWeeklyUpcomingEmail = async (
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

  const { runWeeklyUpcomingCron } = require(
    "./cron/weeklyUpcomingCron"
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
        weeklyUpcoming: true,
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
    let result = await runWeeklyUpcomingCron();

    assert.equal(result.success, false);
    assert.equal(emailRequests, 0);

    pass("Missing test user blocked");

    // 2. Lock unavailable at startup.
    result = await runWeeklyUpcomingCron(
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

    result = await runWeeklyUpcomingCron(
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

    result = await runWeeklyUpcomingCron(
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
    result = await runWeeklyUpcomingCron(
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

    result = await runWeeklyUpcomingCron(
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
    result = await runWeeklyUpcomingCron(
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
    const previousWeek = new Date(
      Date.now() - 7 * 24 * 60 * 60 * 1000
    );

    assert.notEqual(
      getISTWeekKey(previousWeek),
      getISTWeekKey()
    );

    result = await runWeeklyUpcomingCron(
      String(userId),
      false,
      {
        runDate: previousWeek,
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

    pass("Expired IST execution week blocked");

    // 9. Simulate database query failure.
    const originalFind = Transaction.find;

    try {
      Transaction.find = async () => {
        throw new Error("Simulated database failure");
      };

      result = await runWeeklyUpcomingCron(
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
    result = await runWeeklyUpcomingCron(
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

    {
      await clearTestLogs();

      const {
        getISTWeekRange,
      } = require("./utils/notificationDates");

      const { start: monday } = getISTWeekRange();

      const weekKey = getISTWeekKey();

      const dateAt = offset =>
        new Date(
          monday.getTime() +
          offset * 24 * 60 * 60 * 1000
        );

      await Transaction.deleteMany({
        user: userId,
      });

      const otherOwnerId =
        new mongoose.Types.ObjectId();

      const fixtures = [
        { offset: -1, status: "pending" },
        { offset: 0, status: "pending" },
        { offset: 6, status: "pending" },
        { offset: 7, status: "pending" },
        { offset: 3, status: "paid" },
      ];

      try {
        for (const fixture of fixtures) {
          const paid = fixture.status === "paid";

          await Transaction.create({
            user: userId,
            person_name:
              "WEEKLY-RANGE-" + fixture.offset,
            transaction_type: "normal",
            type: "incoming",
            principal_amount: 1000,
            base_interest: 0,
            remaining_balance: paid ? 0 : 1000,
            paid_amount: paid ? 1000 : 0,
            total_paid_amount: paid ? 1000 : 0,
            start_date: dateAt(-40),
            due_date: dateAt(fixture.offset),
            status: fixture.status,
          });
        }

        await Transaction.create({
          user: otherOwnerId,
          person_name: "OTHER-ACCOUNT-" + tag,
          transaction_type: "normal",
          type: "incoming",
          principal_amount: 1000,
          base_interest: 0,
          remaining_balance: 1000,
          start_date: dateAt(-40),
          due_date: dateAt(2),
          status: "pending",
        });

        const originalRangeFind = Transaction.find;

        let selectedTransactions = [];

        try {
          Transaction.find = async function (...args) {
            const transactions =
              await originalRangeFind.apply(this, args);

            selectedTransactions = transactions;

            return transactions;
          };

          result = await runWeeklyUpcomingCron(
            String(userId),
            false,
            {
              assertExecution: async () => true,
            }
          );

          assert.equal(result.success, true);
          assert.equal(result.sent, 1);
          assert.equal(emailRequests, 1);

          const containsDate = offset =>
            selectedTransactions.some(tx =>
              tx.due_date.getTime() ===
              dateAt(offset).getTime()
            );

          assert.ok(!containsDate(-1));

          pass("Previous Sunday excluded");

          assert.ok(containsDate(0));

          pass("Current Monday included");

          assert.ok(containsDate(6));

          pass("Current Sunday included");

          assert.ok(!containsDate(7));

          pass("Next Monday excluded");

          assert.ok(!containsDate(3));

          assert.ok(
            selectedTransactions.every(
              tx => tx.status !== "paid"
            )
          );

          pass("Fully paid transactions excluded");

          assert.equal(selectedTransactions.length, 2);

          assert.ok(
            selectedTransactions.every(
              tx => String(tx.user) === String(userId)
            )
          );

          assert.ok(!containsDate(2));

          pass("Correct account-specific weekly selection");

        } finally {
          Transaction.find = originalRangeFind;
        }

        const weeklyLog =
          await EmailLog.findOne(logFilter);

        assert.ok(weeklyLog);

        assert.equal(weeklyLog.date, weekKey);

        await clearTestLogs();

        await User.updateOne(
          { _id: userId },
          {
            $set: {
              "notifications.weeklyUpcoming": false,
              "notifications.dueToday": true,
              "notifications.dueTomorrow": true,
              "notifications.overdueReminder": true,
            },
          }
        );

        result = await runWeeklyUpcomingCron(
          String(userId),
          false,
          {
            assertExecution: async () => true,
          }
        );

        assert.equal(result.success, true);
        assert.equal(result.usersFound, 0);
        assert.equal(emailRequests, 0);

        assert.equal(
          await EmailLog.countDocuments(logFilter),
          0
        );

        pass("Independent Weekly Upcoming preference respected");

        await User.updateOne(
          { _id: userId },
          {
            $set: {
              "notifications.weeklyUpcoming": true,
            },
          }
        );

        result = await runWeeklyUpcomingCron(
          String(userId),
          false,
          {
            assertExecution: async () => true,
          }
        );

        assert.equal(result.success, true);
        assert.equal(result.sent, 1);

        const mondayLog =
          await EmailLog.findOne(logFilter);

        assert.ok(mondayLog);
        assert.equal(mondayLog.date, weekKey);
        assert.equal(mondayLog.status, "sent");

        pass("Correct Monday reservation key");

        await clearTestLogs();

        const legacyDate =
          dateAt(2).toISOString().slice(0, 10);

        await EmailLog.create({
          user: userId,
          type: "weekly_upcoming",
          date: legacyDate,
          status: "sent",
          attempts: 1,
          sentAt: new Date(),
        });

        result = await runWeeklyUpcomingCron(
          String(userId),
          false,
          {
            assertExecution: async () => true,
          }
        );

        assert.equal(result.success, true);
        assert.equal(result.sent, 0);
        assert.equal(emailRequests, 0);

        assert.equal(
          await EmailLog.countDocuments(logFilter),
          1
        );

        assert.equal(
          await EmailLog.countDocuments({
            ...logFilter,
            date: weekKey,
          }),
          0
        );

        pass("Legacy weekly duplicate protection");

        await clearTestLogs();

        let lockChecks = 0;

        result = await runWeeklyUpcomingCron(
          String(userId),
          false,
          {
            assertExecution: async () => {
              lockChecks++;

              if (lockChecks === 3) {
                throw new Error(
                  "Simulated lock verification failure"
                );
              }

              return true;
            },
          }
        );

        assert.equal(result.success, false);
        assert.equal(result.interrupted, true);
        assert.equal(emailRequests, 0);

        assert.equal(
          await EmailLog.countDocuments(logFilter),
          0
        );

        pass("Lock verification exception before reservation");

        await clearTestLogs();

        lockChecks = 0;

        result = await runWeeklyUpcomingCron(
          String(userId),
          false,
          {
            assertExecution: async () => {
              lockChecks++;

              if (lockChecks === 4) {
                throw new Error(
                  "Simulated lock verification failure"
                );
              }

              return true;
            },
          }
        );

        assert.equal(result.success, false);
        assert.equal(result.interrupted, true);
        assert.equal(result.retryable, 1);
        assert.equal(emailRequests, 0);

        const interruptedLog =
          await EmailLog.findOne(logFilter);

        assert.ok(interruptedLog);

        assert.equal(
          interruptedLog.status,
          "retryable"
        );

        assert.equal(
          interruptedLog.lastError,
          "Execution interrupted before delivery"
        );

        pass("Lock verification exception after reservation");

      } finally {
        await Transaction.deleteMany({
          user: otherOwnerId,
        });
      }
    }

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
