const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs/promises");

async function main() {
  const config = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  assert.ok(!config.error && config.parsed?.MONGO_URI);

  process.env.NODE_ENV = "test";
  process.env.ENABLE_TEST_EMAIL = "false";

  const uri = new URL(process.env.MONGO_URI);

  assert.equal(uri.protocol, "mongodb+srv:");
  assert.equal(uri.username, "vrinloop_test_user");
  assert.equal(uri.pathname, "/vrinloop_test");

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
  });

  assert.equal(mongoose.connection.name, "vrinloop_test");

  const User = require("./models/User");
  const Transaction = require("./models/Transaction");
  const EmailLog = require("./models/EmailLog");

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(i =>
    i.name === "unique_user_email_type_date" &&
    i.unique === true &&
    JSON.stringify(i.key) ===
      JSON.stringify({user: 1, type: 1, date: 1})
  ));

  const { getDueDateRange } =
    require("./utils/notificationDates");

  const jobs = [
    ["due_today", require("./cron/dueTodayCron").runDueTodayCron],
    ["due_tomorrow", require("./cron/dueTomorrowCron").runDueTomorrowCron],
    ["overdue", require("./cron/overdueCron").runOverdueCron],
    ["weekly_upcoming", require("./cron/weeklyUpcomingCron").runWeeklyUpcomingCron],
    ["monthly_statement", require("./cron/monthlyStatementCron").runMonthlyStatementCron],
  ];

  const idA = new mongoose.Types.ObjectId();
  const idB = new mongoose.Types.ObjectId();

  const tag = crypto.randomUUID();
  const emailA = `retry-a-${tag}@example.com`;
  const emailB = `retry-b-${tag}@example.com`;

  const markerA = "OWNER-A-" + tag;
  const markerB = "OWNER-B-" + tag;

  const ids = [idA, idB];

  let responseStatus = 429;
  let requests = [];
  let violations = [];
  let passed = 0;

  // Replace fetch before enabling simulated delivery.
  // No real HTTP requests are made.

  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);

    requests.push(body);

    if (
      url !== "https://api.brevo.com/v3/smtp/email" ||
      body.to?.length !== 1 ||
      body.to[0].email !== emailA ||
      body.htmlContent?.includes(markerB)
    ) {
      violations.push("Unexpected recipient or account data");
      throw new Error("Unsafe email request blocked");
    }

    return {
      ok: responseStatus === 201,
      status: responseStatus,
      headers: {
        get: name =>
          name.toLowerCase() === "retry-after"
            ? "1800"
            : null,
      },
      json: async () => ({
        messageId: "mock-" + crypto.randomUUID(),
      }),
    };
  };

  process.env.BREVO_API_KEY = "mock-key";
  process.env.BREVO_SENDER_EMAIL = "sender@example.com";
  process.env.TEST_EMAIL_RECIPIENT = emailA;

  // Mock the mail utility for monthly attachments.
  // Keep real sendMail classification for reminders.

  const mailPath = require.resolve("./utils/sendMail");
  const realSendMail = require(mailPath);

  require.cache[mailPath].exports = async (
    to, subject, html, file
  ) => {
    assert.equal(to, emailA);

    if (!file) {
      return realSendMail(to, subject, html);
    }

    const pdf = await fs.readFile(file);

    assert.equal(
      pdf.subarray(0, 5).toString(),
      "%PDF-"
    );

    requests.push({
      to: [{email: to}],
      subject,
      htmlContent: html,
      file,
    });

    if (responseStatus === 429) {
      throw Object.assign(new Error("Mock rate limit"), {
        deliveryState: "retryable",
        httpStatus: 429,
        retryAfterMs: 1800000,
      });
    }

    return true;
  };

  // Reload modules so they capture the mocked mail utility.

  delete require.cache[
    require.resolve("./services/notificationService")
  ];

  const jobFiles = [
    "dueTodayCron",
    "dueTomorrowCron",
    "overdueCron",
    "weeklyUpcomingCron",
    "monthlyStatementCron",
  ];

  for (const file of jobFiles) {
    delete require.cache[
      require.resolve("./cron/" + file)
    ];
  }

  const runs = [
    require("./cron/dueTodayCron").runDueTodayCron,
    require("./cron/dueTomorrowCron").runDueTomorrowCron,
    require("./cron/overdueCron").runOverdueCron,
    require("./cron/weeklyUpcomingCron").runWeeklyUpcomingCron,
    require("./cron/monthlyStatementCron").runMonthlyStatementCron,
  ];

  function pass(name) {
    passed++;
    console.log("PASS " + passed + ": " + name);
  }

  const preferences = {
    dueToday: true,
    dueTomorrow: true,
    overdueReminder: true,
    weeklyUpcoming: true,
    monthlyStatement: true,
  };

  try {
    for (const [id, email, name] of [
      [idA, emailA, markerA],
      [idB, emailB, markerB],
    ]) {
      await User.create({
        _id: id,
        email,
        name,
        phone: "0000000000",
        password: crypto.randomBytes(64).toString("hex"),
        notifications: preferences,
      });

      for (const offset of [-1, 0, 1]) {
        await Transaction.create({
          user: id,
          person_name: name + "-" + offset,
          transaction_type: "normal",
          type: "incoming",
          principal_amount: 1000,
          base_interest: 0,
          remaining_balance: 1000,
          start_date: getDueDateRange(-10, 1).start,
          due_date: getDueDateRange(offset, 1).start,
          status: "pending",
        });
      }
    }

    process.env.ENABLE_TEST_EMAIL = "true";

    console.log("Isolated database verified.");
    console.log("All email requests mocked.");

    // Retry-only execution must not create logs.

    for (const run of runs) {
      await run(String(idA), true);
    }

    assert.equal(
      await EmailLog.countDocuments({user: idA}),
      0
    );

    assert.equal(requests.length, 0);

    pass("Retry-only mode cannot create reservations");

    // Test each cron independently.

    for (let i = 0; i < runs.length; i++) {
      const type = jobs[i][0];
      const run = runs[i];

      console.log("\n========== " + type + " ==========");

      responseStatus = 429;
      requests = [];

      const started = Date.now();

      await run(String(idA));

      let log = await EmailLog.findOne({
        user: idA,
        type,
      });

      assert.ok(log, "Reservation missing: " + type);
      assert.equal(log.status, "retryable");
      assert.equal(log.attempts, 1);
      assert.equal(requests.length, 1);

      assert.ok(
        log.nextRetryAt.getTime() >= started + 1800000
      );

      pass(type + ": rate limit and Retry-After recorded");

      await run(String(idA), true);

      assert.equal(requests.length, 1);

      pass(type + ": early retry blocked");

      const updated = await EmailLog.updateOne(
        {
          _id: log._id,
          user: idA,
          type,
          status: "retryable",
          attempts: 1,
        },
        {
          $set: {
            nextRetryAt: new Date(Date.now() - 1000),
          },
        }
      );

      assert.equal(updated.modifiedCount, 1);

      responseStatus = 201;

      await run(String(idA), true);

      log = await EmailLog.findById(log._id);

      assert.equal(log.status, "sent");
      assert.equal(log.attempts, 2);
      assert.equal(log.nextRetryAt, null);
      assert.ok(log.sentAt);
      assert.equal(requests.length, 2);

      pass(type + ": successful retry");

      await run(String(idA));
      await run(String(idA), true);

      assert.equal(requests.length, 2);

      pass(type + ": duplicate resend blocked");

      if (type === "monthly_statement") {
        for (const request of requests) {
          assert.ok(request.file);

          await assert.rejects(
            () => fs.access(request.file),
            error => error.code === "ENOENT"
          );
        }

        pass("Monthly PDF files removed");
      }
    }

    assert.equal(violations.length, 0);

    assert.equal(
      await EmailLog.countDocuments({user: idB}),
      0
    );

    pass("Other account excluded from email execution");

    // Remove only this temporary user's due-today log
    // to exercise notification preference checks.

    await EmailLog.deleteMany({
      user: idA,
      type: "due_today",
    });

    await User.updateOne(
      {_id: idA},
      {$set: {"notifications.dueToday": false}}
    );

    requests = [];

    await runs[0](String(idA));

    assert.equal(requests.length, 0);

    assert.equal(
      await EmailLog.countDocuments({
        user: idA,
        type: "due_today",
      }),
      0
    );

    pass("Disabled notification preference respected");

    await User.updateOne(
      {_id: idA},
      {$set: {"notifications.dueToday": true}}
    );

    const today = getDueDateRange(0, 1);

    await Transaction.updateMany(
      {
        user: idA,
        due_date: {
          $gte: today.start,
          $lt: today.end,
        },
      },
      {
        $set: {
          status: "paid",
          paid_amount: 1000,
          total_paid_amount: 1000,
          remaining_balance: 0,
        },
      }
    );

    await runs[0](String(idA));

    assert.equal(requests.length, 0);

    pass("Completed payments excluded from reminders");

    console.log("\nALL " + passed + " TESTS PASSED");

  } finally {
    process.env.ENABLE_TEST_EMAIL = "false";

    const logs = await EmailLog.deleteMany({
      user: {$in: ids},
    });

    const transactions = await Transaction.deleteMany({
      user: {$in: ids},
    });

    const users = await User.deleteMany({
      _id: {$in: ids},
    });

    console.log("Temporary logs removed:", logs.deletedCount);
    console.log("Temporary transactions removed:", transactions.deletedCount);
    console.log("Temporary users removed:", users.deletedCount);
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
