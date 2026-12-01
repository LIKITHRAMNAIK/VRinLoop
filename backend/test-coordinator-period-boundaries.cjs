const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
const RealDate = global.Date;
const originalEnv = { ...process.env };

let clock;
let passed = 0;
let acquisitionCalls = 0;
let runnerCalls = 0;

const types = [
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
];

const runnerNames = {
  dueTodayCron: "runDueTodayCron",
  dueTomorrowCron: "runDueTomorrowCron",
  overdueCron: "runOverdueCron",
  weeklyUpcomingCron: "runWeeklyUpcomingCron",
  monthlyStatementCron: "runMonthlyStatementCron",
};

function pass(name) {
  console.log(`PASS ${++passed}: ${name}`);
}

// Use real calendar calculations with a controlled clock.
global.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [clock]));
  }

  static now() {
    return clock;
  }
};

function setClock(value) {
  clock = RealDate.parse(value);

  assert.ok(Number.isFinite(clock));

  acquisitionCalls = 0;
  runnerCalls = 0;
}

process.env.NODE_ENV = "production";
process.env.ENABLE_CRON = "true";
process.env.ENABLE_TEST_EMAIL = "false";

let execute;
let identity;

try {
  Module._load = function(request, parent, isMain) {
    // Load the actual identity utility without MongoDB.
    if (
      parent?.filename.endsWith(
        "notificationJobLock.js"
      ) &&
      request === "../models/NotificationJob"
    ) {
      return {};
    }

    if (
      parent?.filename.endsWith(
        "notificationCoordinator.js"
      )
    ) {
      if (
        request === "../utils/notificationJobLock"
      ) {
        return {
          getJobIdentity: identity,

          acquireJob: async () => {
            acquisitionCalls++;
            return null;
          },

          completeJob: async () => {
            throw new Error("Unexpected completion");
          },

          failJob: async () => {
            throw new Error("Unexpected failure update");
          },
        };
      }

      if (
        request === "../utils/notificationLease"
      ) {
        return {
          startNotificationLease: () => {
            throw new Error("Unexpected lease");
          },
        };
      }

      for (const [file, name] of Object.entries(
        runnerNames
      )) {
        if (request === `../cron/${file}`) {
          return {
            [name]: async () => {
              runnerCalls++;
              throw new Error("Unexpected runner");
            },
          };
        }
      }

      if (
        request !== "../utils/notificationSchedule"
      ) {
        throw new Error(
          "Unexpected coordinator dependency"
        );
      }
    }

    return originalLoad.apply(this, arguments);
  };

  identity = require(
    "./utils/notificationJobLock"
  ).getJobIdentity;

  execute = require(
    "./services/notificationCoordinator"
  ).executeNotificationJob;

} finally {
  Module._load = originalLoad;
}

async function checkBoundary(
  type,
  before,
  after,
  oldKey,
  newKey,
  name
) {
  setClock(before);

  assert.equal(
    identity(type, new Date()).periodKey,
    oldKey
  );

  setClock(after);

  assert.equal(
    identity(type, new Date()).periodKey,
    newKey
  );

  const result = await execute(
    type,
    "startup",
    { expectedPeriodKey: oldKey }
  );

  assert.equal(result.status, "period_changed");
  assert.equal(result.success, false);
  assert.equal(result.periodKey, newKey);
  assert.equal(acquisitionCalls, 0);
  assert.equal(runnerCalls, 0);

  pass(name);
}

async function main() {
  for (const type of [
    "due_today",
    "due_tomorrow",
    "overdue",
  ]) {
    await checkBoundary(
      type,
      "2026-12-01T18:29:59.999Z",
      "2026-12-01T18:30:00.000Z",
      "2026-12-01",
      "2026-12-02",
      `${type}: IST midnight rollover blocked`
    );
  }

  await checkBoundary(
    "weekly_upcoming",
    "2026-12-06T18:29:59.999Z",
    "2026-12-06T18:30:00.000Z",
    "2026-11-30",
    "2026-12-07",
    "Sunday to Monday rollover blocked"
  );

  await checkBoundary(
    "monthly_statement",
    "2026-11-30T18:29:59.999Z",
    "2026-11-30T18:30:00.000Z",
    "2026-11",
    "2026-12",
    "Monthly rollover blocked"
  );

  await checkBoundary(
    "monthly_statement",
    "2026-12-31T18:29:59.999Z",
    "2026-12-31T18:30:00.000Z",
    "2026-12",
    "2027-01",
    "Monthly year transition blocked"
  );

  await checkBoundary(
    "due_today",
    "2026-12-31T18:29:59.999Z",
    "2026-12-31T18:30:00.000Z",
    "2026-12-31",
    "2027-01-01",
    "Daily year transition blocked"
  );

  // December 7, 2026, Monday, 11:30 AM IST.
  // All five notification types are eligible.
  for (const type of types) {
    setClock("2026-12-07T06:00:00.000Z");

    const periodKey =
      identity(type, new Date()).periodKey;

    const result = await execute(
      type,
      "startup",
      { expectedPeriodKey: periodKey }
    );

    assert.equal(result.status, "not_acquired");
    assert.equal(acquisitionCalls, 1);
    assert.equal(runnerCalls, 0);

    pass(`${type}: matching period accepted`);
  }

  setClock("2026-12-07T06:00:00.000Z");

  const internal = await execute(
    "due_today",
    "internal_cron"
  );

  assert.equal(internal.status, "not_acquired");
  assert.equal(acquisitionCalls, 1);

  pass("Existing internal cron call compatible");

  setClock("2026-12-07T06:00:00.000Z");

  const external = await execute(
    "due_today",
    "external_scheduler"
  );

  assert.equal(external.status, "not_acquired");
  assert.equal(acquisitionCalls, 1);

  pass("Existing external scheduler call compatible");

  // 7:59:59 AM IST.
  setClock("2026-12-07T02:29:59.000Z");

  const early = await execute(
    "due_today",
    "startup",
    {
      expectedPeriodKey:
        identity("due_today", new Date()).periodKey,
    }
  );

  assert.equal(early.status, "not_due");
  assert.equal(acquisitionCalls, 0);

  pass("Matching period cannot bypass schedule");

  setClock("2026-12-07T06:00:00.000Z");

  const invalid = await execute(
    "due_today",
    "startup",
    { expectedPeriodKey: "invalid-period" }
  );

  assert.equal(invalid.status, "period_changed");
  assert.equal(acquisitionCalls, 0);

  pass("Invalid expected period blocked");

  process.env.NODE_ENV = "test";

  const disabled = await execute(
    "due_today",
    "startup",
    {
      expectedPeriodKey:
        identity("due_today", new Date()).periodKey,
    }
  );

  assert.equal(disabled.status, "disabled");
  assert.equal(acquisitionCalls, 0);

  pass("Test mode protection preserved");

  console.log(`ALL ${passed} TESTS PASSED`);
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error);
    process.exitCode = 1;
  })
  .finally(() => {
    global.Date = RealDate;

    for (const key of [
      "NODE_ENV",
      "ENABLE_CRON",
      "ENABLE_TEST_EMAIL",
    ]) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
  });
