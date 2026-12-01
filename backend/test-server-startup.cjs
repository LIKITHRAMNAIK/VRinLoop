const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  require("node:path").join(__dirname, "server.js"),
  "utf8"
);

const start = source.indexOf(
  "const verifyEmailReservationIndex ="
);

const end = source.lastIndexOf("startServer();");

assert.ok(start >= 0 && end > start);

const startupCode = source.slice(start, end);

const validIndex = {
  name: "unique_user_email_type_date",
  key: { user: 1, type: 1, date: 1 },
  unique: true
};

const expectedSchedules = [
  "0 8 * * *",
  "5 8 * * *",
  "0 9 * * *",
  "0 8 * * 1",
  "0 9 3 * *",
  "*/5 * * * *"
];

const jobNames = [
  "runDueTodayCron",
  "runDueTomorrowCron",
  "runOverdueCron",
  "runWeeklyUpcomingCron",
  "runMonthlyStatementCron",
  "runEmailRetryCron"
];

let passed = 0;

const check = (condition, label) => {
  assert.ok(condition, label);
  console.log(`[PASS ${++passed}] ${label}`);
};

async function simulate(options = {}) {
  const scheduled = [];
  const listeners = [];
  const executions = [];
  const exits = [];
  const errors = [];

  let indexReads = 0;
  let disconnects = 0;
  let connected = false;

  const context = {
    PORT: 5000,
    isTestMode: options.testMode || false,

    process: {
      env: {
        ENABLE_CRON: options.enableCron
      },
      exit: code => exits.push(code)
    },

    console: {
      log: () => {},
      error: (...args) => errors.push(args.join(" "))
    },

    connectDB: async () => {
      if (options.connectionFailure) {
        throw new Error("Mock connection failure");
      }
      connected = true;
    },

    mongoose: {
      connection: {
        name: options.databaseName ||
          (options.testMode ? "vrinloop_test" : "test"),

        db: {
          collection: name => {
            assert.equal(name, "emaillogs");

            return {
              indexes: async () => {
                assert.ok(connected);
                indexReads++;

                if (options.indexFailure) {
                  throw new Error("Mock index lookup failure");
                }

                return options.indexes ?? [validIndex];
              }
            };
          }
        }
      },

      disconnect: async () => {
        disconnects++;
      }
    },

    cron: {
      schedule: (expression, callback, settings) => {
        assert.ok(connected);

        scheduled.push({
          expression,
          callback,
          settings
        });
      }
    },

    app: {
      listen: (...args) => {
        assert.ok(connected);
        listeners.push(args.slice(0, -1));

        const callback = args.at(-1);

        if (typeof callback === "function") {
          callback();
        }
      }
    }
  };

  for (const name of jobNames) {
    context[name] = async (...args) => {
      executions.push({ name, args });

      if (
        options.retryFailure &&
        name === "runEmailRetryCron"
      ) {
        throw new Error("Mock retry failure");
      }
    };
  }

  await vm.runInNewContext(
    startupCode + "\nstartServer();",
    context
  );

  return {
    scheduled,
    listeners,
    executions,
    exits,
    errors,
    indexReads,
    disconnects
  };
}

async function main() {
  let result = await simulate();

  check(
    result.scheduled.length === 6,
    "Valid index enables all six cron jobs"
  );

  check(
    JSON.stringify(
      result.scheduled.map(job => job.expression)
    ) === JSON.stringify(expectedSchedules),
    "All six cron expressions are correct"
  );

  check(
    result.scheduled.every(
      job => job.settings.timezone === "Asia/Kolkata"
    ),
    "All cron jobs use IST"
  );

  check(
    result.scheduled.every(
      job => job.settings.noOverlap === true
    ),
    "Overlap protection enabled for every cron job"
  );

  check(
    result.listeners.length === 1 &&
    result.listeners[0][0] === 5000 &&
    result.listeners[0].length === 1 &&
    result.exits.length === 0,
    "Production API starts normally"
  );

  for (const job of result.scheduled) {
    await job.callback({
      mockCronContext: true
    });
  }

  check(
    JSON.stringify(
      result.executions.map(job => job.name)
    ) === JSON.stringify(jobNames),
    "All six callbacks invoke the correct jobs"
  );

  check(
    result.executions.every(
      job => job.args.length === 0
    ),
    "Cron context is not forwarded as a user ID"
  );

  result = await simulate({ indexes: [] });

  check(
    result.scheduled.length === 0 &&
    result.listeners.length === 1 &&
    result.exits.length === 0,
    "Missing index blocks cron but preserves API"
  );

  result = await simulate({
    indexes: [{ ...validIndex, unique: false }]
  });

  check(
    result.scheduled.length === 0 &&
    result.listeners.length === 1,
    "Non-unique index blocks notification scheduling"
  );

  result = await simulate({
    indexFailure: true
  });

  check(
    result.scheduled.length === 0 &&
    result.listeners.length === 1,
    "Index lookup failure preserves API availability"
  );

  result = await simulate({
    enableCron: "false"
  });

  check(
    result.scheduled.length === 0 &&
    result.indexReads === 0 &&
    result.listeners.length === 1,
    "ENABLE_CRON=false disables all scheduling"
  );

  result = await simulate({
    testMode: true,
    enableCron: "true"
  });

  check(
    result.scheduled.length === 0 &&
    result.indexReads === 0,
    "Test mode overrides cron enablement"
  );

  check(
    result.listeners.length === 1 &&
    result.listeners[0][1] === "127.0.0.1",
    "Test API binds exclusively to localhost"
  );

  result = await simulate({
    testMode: true,
    databaseName: "test"
  });

  check(
    result.scheduled.length === 0 &&
    result.listeners.length === 0 &&
    result.disconnects === 1 &&
    result.exits[0] === 1,
    "Unsafe test database blocks startup"
  );

  result = await simulate({
    connectionFailure: true
  });

  check(
    result.scheduled.length === 0 &&
    result.listeners.length === 0 &&
    result.exits[0] === 1,
    "Database connection failure blocks startup"
  );

  result = await simulate({
    retryFailure: true
  });

  await result.scheduled[5].callback();

  check(
    result.errors.some(
      message => message.includes(
        "[email_retry] Scheduler failed:"
      )
    ) &&
    result.exits.length === 0,
    "Retry scheduler handles rejected execution"
  );

  console.log(`\nALL ${passed} CHECKS PASSED`);
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
