const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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
  process.env.ENABLE_EXTERNAL_SCHEDULER = "false";
  process.env.ENABLE_NOTIFICATION_RECOVERY = "false";

  global.fetch = async () => {
    throw new Error("External HTTP blocked");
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
  const Lease = require("./utils/notificationLease");
  const Schedule = require("./utils/notificationSchedule");

  assert.equal(
    await Job.countDocuments({}),
    0,
    "Notification test collection must be empty"
  );

  const RealDate = global.Date;

  let clock = RealDate.parse(
    "2026-12-07T06:00:00.000Z"
  );

  class TestDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [clock]));
    }

    static now() {
      return clock;
    }
  }

  global.Date = TestDate;

  const types = [
    "due_today",
    "due_tomorrow",
    "overdue",
    "weekly_upcoming",
    "monthly_statement",
  ];

  const names = [
    "DueToday",
    "DueTomorrow",
    "Overdue",
    "WeeklyUpcoming",
    "MonthlyStatement",
  ];

  const ids = types.map(
    type => L.getJobIdentity(type).id
  );

  const calls = Object.fromEntries(
    types.map(type => [type, 0])
  );

  let behavior = {};

  function mockRunner(type) {
    return async (user, retry, options) => {
      calls[type]++;

      assert.equal(user, null);
      assert.equal(retry, false);
      assert.equal(
        await options.assertExecution(),
        true
      );

      if (behavior[type]) {
        await behavior[type](options);
      }

      return {
        type,
        success: true,
        interrupted: false,
        processingErrors: 0,
        cleanupErrors: 0,
      };
    };
  }

  const dependencies = {
    "../utils/notificationJobLock": L,
    "../utils/notificationLease": Lease,
    "../utils/notificationSchedule": Schedule,
  };

  names.forEach((name, i) => {
    const filename =
      name[0].toLowerCase() + name.slice(1);

    dependencies[`../cron/${filename}Cron`] = {
      [`run${name}Cron`]: mockRunner(types[i]),
    };
  });

  const sandbox = {
    module: { exports: {} },
    Date: TestDate,
    console,
    process: {
      env: {
        NODE_ENV: "production",
        ENABLE_CRON: "true",
      },
    },
    require(request) {
      if (!Object.hasOwn(dependencies, request)) {
        throw new Error(
          "Unexpected coordinator dependency"
        );
      }

      return dependencies[request];
    },
  };

  const source = fs.readFileSync(
    path.join(
      __dirname,
      "services",
      "notificationCoordinator.js"
    ),
    "utf8"
  );

  const read = type =>
    Job.findById(L.getJobIdentity(type).id).lean();

  try {
    vm.runInNewContext(source, sandbox, {
      filename: "notificationCoordinator.js",
    });

    const execute =
      sandbox.module.exports.executeNotificationJob;

    const run = (
      type,
      source = "internal_cron",
      options = {}
    ) => execute(type, source, options);

    assert.equal(process.env.NODE_ENV, "test");
    assert.equal(process.env.ENABLE_CRON, "false");

    pass("Actual process remains in safe test mode");

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        run(
          "due_today",
          [
            "internal_cron",
            "external_scheduler",
            "startup",
          ][i % 3]
        )
      )
    );

    assert.equal(
      results.filter(r => r.status === "completed").length,
      1
    );

    assert.equal(
      results.filter(r => r.status === "not_acquired").length,
      11
    );

    pass("Concurrent coordinator requests execute once");

    assert.equal(calls.due_today, 1);
    pass("Duplicate runner execution prevented");

    const completed = await read("due_today");

    assert.equal(completed.status, "completed");
    assert.equal(completed.attempts, 1);
    assert.equal(completed.lockToken, null);
    assert.equal(completed.leaseUntil, null);
    assert.ok(completed.completedAt);

    pass("Actual MongoDB completion recorded");

    assert.equal(
      (await run("due_today", "startup")).status,
      "not_acquired"
    );

    assert.equal(calls.due_today, 1);
    pass("Completed job cannot execute again");

    behavior.due_tomorrow = async () => {
      throw new Error("Simulated runner failure");
    };

    assert.equal(
      (await run("due_tomorrow")).status,
      "failed"
    );

    assert.equal(
      (await read("due_tomorrow")).status,
      "failed"
    );

    pass("Runner failure recorded in MongoDB");

    assert.equal(
      (await run("due_tomorrow")).status,
      "not_acquired"
    );

    assert.equal(calls.due_tomorrow, 1);
    pass("Immediate retry blocked");

    await Job.updateOne(
      {
        _id: L.getJobIdentity("due_tomorrow").id,
        status: "failed",
        attempts: 1,
      },
      {
        $set: {
          updatedAt: new Date(
            Date.now() - L.RETRY_DELAY_MS - 1000
          ),
        },
      },
      { timestamps: false }
    );

    delete behavior.due_tomorrow;

    assert.equal(
      (await run("due_tomorrow", "startup")).status,
      "completed"
    );

    assert.equal(
      (await read("due_tomorrow")).attempts,
      2
    );

    pass("Failed job recovered successfully");

    const oldLock = await L.acquireJob(
      "overdue",
      "internal_cron"
    );

    assert.ok(oldLock);

    await Job.updateOne(
      {
        _id: oldLock._id,
        lockToken: oldLock.lockToken,
      },
      {
        $set: {
          leaseUntil: new Date(Date.now() - 1000),
        },
      }
    );

    assert.equal(
      (await run("overdue", "startup")).status,
      "completed"
    );

    assert.equal((await read("overdue")).attempts, 2);
    pass("Expired job lease recovered");

    assert.equal(await L.ownsJobLock(oldLock), false);
    assert.equal(await L.completeJob(oldLock), false);
    assert.equal(await L.failJob(oldLock), false);

    pass("Previous execution owner cannot modify job");

    behavior.weekly_upcoming = async options => {
      const id =
        L.getJobIdentity("weekly_upcoming").id;

      await Job.updateOne(
        { _id: id, status: "running" },
        {
          $set: {
            leaseUntil: new Date(Date.now() - 1000),
          },
        }
      );

      assert.equal(
        await options.assertExecution(),
        false
      );
    };

    assert.equal(
      (await run("weekly_upcoming")).status,
      "lock_lost"
    );

    assert.equal(
      (await read("weekly_upcoming")).status,
      "running"
    );

    pass("Coordinator detects actual database lease loss");

    delete behavior.weekly_upcoming;

    assert.equal(
      (await run("weekly_upcoming", "startup")).status,
      "completed"
    );

    assert.equal(
      (await read("weekly_upcoming")).attempts,
      2
    );

    pass("Lost lease recovered by a new execution");

    behavior.monthly_statement = async () => {
      throw new Error("Simulated persistent failure");
    };

    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(
        (await run("monthly_statement")).status,
        "failed"
      );

      assert.equal(
        (await read("monthly_statement")).attempts,
        attempt
      );

      await Job.updateOne(
        {
          _id: L.getJobIdentity("monthly_statement").id,
          status: "failed",
          attempts: attempt,
        },
        {
          $set: {
            updatedAt: new Date(
              Date.now() - L.RETRY_DELAY_MS - 1000
            ),
          },
        },
        { timestamps: false }
      );
    }

    assert.equal(
      (await run("monthly_statement")).status,
      "not_acquired"
    );

    assert.equal(calls.monthly_statement, 3);
    pass("Fourth coordinator attempt blocked");

    const before = calls.due_today;

    assert.equal(
      (await run("due_today", "startup", {
        expectedPeriodKey: "2020-01-01",
      })).status,
      "period_changed"
    );

    assert.equal(calls.due_today, before);
    pass("Expired expected period blocked");

    sandbox.process.env.NODE_ENV = "test";

    assert.equal(
      (await run("due_today")).status,
      "disabled"
    );

    pass("Coordinator test-mode guard preserved");

    assert.equal(await Job.countDocuments({}), 5);
    pass("Only five expected job fixtures exist");

    assert.equal(process.env.NODE_ENV, "test");
    assert.equal(process.env.ENABLE_TEST_EMAIL, "false");

    pass("Actual process safety flags preserved");

  } finally {
    global.Date = RealDate;

    const result = await Job.deleteMany({
      _id: { $in: ids },
    });

    console.log(
      "Temporary job records removed:",
      result.deletedCount
    );

    assert.equal(await Job.countDocuments({}), 0);

    pass("Temporary test fixtures cleaned up");
  }

  console.log(`ALL ${passed} TESTS PASSED`);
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
