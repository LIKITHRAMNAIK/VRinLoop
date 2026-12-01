const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "server.js"),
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
  unique: true,
};

const expectedSchedules = [
  "0 8 * * *",
  "5 8 * * *",
  "0 9 * * *",
  "0 8 * * 1",
  "0 9 3 * *",
  "*/5 * * * *",
];

const jobTypes = [
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
];

let passed = 0;

function check(condition, label) {
  assert.ok(condition, label);
  console.log(`[PASS ${++passed}] ${label}`);
}

async function simulate(options = {}) {
  const scheduled = [];
  const listeners = [];
  const executions = [];
  const recoveries = [];
  const exits = [];
  const errors = [];
  const events = [];

  let indexReads = 0;
  let disconnects = 0;
  let connected = false;
  let listening = false;
  let listenerCallback = null;
  let releaseRecovery = null;

  const state = {
    indexes: options.indexes ?? [validIndex],
    indexFailure: options.indexFailure || false,
  };

  const env = {
    ENABLE_CRON: options.enableCron,
    ENABLE_NOTIFICATION_RECOVERY:
      options.enableRecovery,
  };

  const context = {
    PORT: 5000,
    isTestMode: options.testMode || false,

    process: {
      env,
      exit: code => exits.push(code),
    },

    console: {
      log: () => {},
      error: (...args) => errors.push(args.join(" ")),
    },

    connectDB: async () => {
      if (options.connectionFailure) {
        throw new Error("Mock connection failure");
      }

      connected = true;
      events.push("database_connected");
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

                if (state.indexFailure) {
                  throw new Error("Mock index lookup failure");
                }

                return state.indexes;
              },
            };
          },
        },
      },

      disconnect: async () => {
        disconnects++;
      },
    },

    cron: {
      schedule: (expression, callback, settings) => {
        assert.ok(connected);

        scheduled.push({
          expression,
          callback,
          settings,
        });
      },
    },

    app: {
      listen: (...args) => {
        assert.ok(connected);

        listeners.push(args.slice(0, -1));
        listenerCallback = args.at(-1);

        if (!options.deferListener) {
          listening = true;
          events.push("api_listening");
          listenerCallback();
        }
      },
    },

    executeNotificationJob: async (...args) => {
      executions.push({
        name: "coordinator",
        args,
      });

      if (options.coordinatorFailure) {
        throw new Error("Mock coordinator failure");
      }

      return {
        success: !options.coordinatorIncomplete,
        status: options.coordinatorIncomplete
          ? "failed"
          : "completed",
      };
    },

    runEmailRetryCron: async (...args) => {
      executions.push({
        name: "retry",
        args,
      });

      if (options.retryFailure) {
        throw new Error("Mock retry failure");
      }
    },

    recoverMissedNotifications: async (...args) => {
      const config = args[0];

      recoveries.push({
        source: config.source,
        args,
        listening,
      });

      events.push("recovery_started");

      assert.equal(args.length, 1);

      assert.equal(
        typeof config.verifyEmailReservationIndex,
        "function"
      );

      if (
        !(await config.verifyEmailReservationIndex())
      ) {
        return {
          success: false,
          status: "safety_blocked",
        };
      }

      if (options.recoveryFailure) {
        throw new Error("Mock recovery failure");
      }

      if (options.holdRecovery) {
        await new Promise(resolve => {
          releaseRecovery = resolve;
        });
      }

      events.push("recovery_finished");

      return options.recoveryResult || {
        success: true,
        status: "scan_completed",
      };
    },
  };

  const flush = () =>
    new Promise(resolve => setImmediate(resolve));

  await vm.runInNewContext(
    startupCode + "\nstartServer();",
    context
  );

  await flush();

  return {
    scheduled,
    listeners,
    executions,
    recoveries,
    exits,
    errors,
    events,
    env,
    state,
    flush,

    get indexReads() {
      return indexReads;
    },

    get disconnects() {
      return disconnects;
    },

    startListening() {
      assert.equal(listening, false);
      assert.equal(typeof listenerCallback, "function");

      listening = true;
      events.push("api_listening");
      listenerCallback();
    },

    releaseRecovery() {
      assert.equal(typeof releaseRecovery, "function");
      releaseRecovery();
    },
  };
}

async function main() {
  let result = await simulate();

  check(
    result.scheduled.length === 6,
    "Valid index enables original six schedules"
  );

  check(
    JSON.stringify(
      result.scheduled.map(job => job.expression)
    ) === JSON.stringify(expectedSchedules),
    "Original six cron expressions preserved"
  );

  check(
    result.scheduled.every(
      job => job.settings.timezone === "Asia/Kolkata"
    ),
    "All original schedules use IST"
  );

  check(
    result.scheduled.every(
      job => job.settings.noOverlap === true
    ),
    "Original overlap protection preserved"
  );

  check(
    result.listeners.length === 1 &&
    result.listeners[0][0] === 5000 &&
    result.listeners[0].length === 1 &&
    result.exits.length === 0,
    "Production API starts normally"
  );

  check(
    result.recoveries.length === 0,
    "Recovery disabled by default"
  );

  for (const job of result.scheduled) {
    await job.callback({
      mockCronContext: true,
    });
  }

  check(
    result.executions.length === 6 &&
    jobTypes.every((type, index) =>
      result.executions[index].name === "coordinator" &&
      result.executions[index].args[0] === type &&
      result.executions[index].args[1] === "internal_cron"
    ) &&
    result.executions[5].name === "retry",
    "All five jobs use coordinator and retry remains separate"
  );

  check(
    result.executions.slice(0, 5).every(
      execution => execution.args.length === 2
    ) &&
    result.executions[5].args.length === 0,
    "Cron context never forwarded to notification jobs"
  );

  check(
    result.indexReads === 7,
    "Safety index rechecked before all six executions"
  );

  result = await simulate({
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 7,
    "Recovery enabled adds seventh schedule"
  );

  check(
    JSON.stringify(
      result.scheduled.map(job => job.expression)
    ) === JSON.stringify([
      ...expectedSchedules,
      "*/15 * * * *",
    ]),
    "Recovery runs every 15 minutes"
  );

  check(
    result.scheduled.every(job =>
      job.settings.timezone === "Asia/Kolkata" &&
      job.settings.noOverlap === true
    ),
    "All seven schedules use IST and overlap protection"
  );

  check(
    result.recoveries.length === 1 &&
    result.recoveries[0].source === "startup",
    "Startup recovery invoked exactly once"
  );

  check(
    result.recoveries[0].listening === true &&
    result.events.indexOf("api_listening") <
      result.events.indexOf("recovery_started"),
    "Startup recovery begins after API listener"
  );

  await result.scheduled[6].callback({
    mockCronContext: true,
  });

  check(
    result.recoveries.length === 2 &&
    result.recoveries[1].source === "internal_cron",
    "Periodic recovery uses internal cron source"
  );

  check(
    result.recoveries.every(recovery =>
      recovery.args.length === 1 &&
      Object.keys(recovery.args[0]).sort().join(",") ===
        "source,verifyEmailReservationIndex"
    ),
    "Recovery receives only source and safety callback"
  );

  check(
    result.indexReads === 3,
    "Startup and periodic recovery receive working safety gate"
  );

  result = await simulate({
    enableRecovery: "true",
    deferListener: true,
  });

  check(
    result.recoveries.length === 0,
    "Startup recovery waits for listener callback"
  );

  result.startListening();
  await result.flush();

  check(
    result.recoveries.length === 1 &&
    result.recoveries[0].listening,
    "Listener callback triggers startup recovery"
  );

  result = await simulate({
    enableRecovery: "true",
    holdRecovery: true,
  });

  check(
    result.listeners.length === 1 &&
    result.events.includes("recovery_started") &&
    !result.events.includes("recovery_finished") &&
    result.exits.length === 0,
    "Pending recovery does not block server startup"
  );

  result.releaseRecovery();
  await result.flush();

  check(
    result.events.includes("recovery_finished"),
    "Background recovery completes asynchronously"
  );

  for (const flag of ["false", "TRUE", "1", ""]) {
    result = await simulate({
      enableRecovery: flag,
    });

    check(
      result.scheduled.length === 6 &&
      result.recoveries.length === 0,
      `Recovery flag ${JSON.stringify(flag)} stays disabled`
    );
  }

  result = await simulate({
    indexes: [],
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.listeners.length === 1 &&
    result.exits.length === 0,
    "Missing index blocks notifications but preserves API"
  );

  result = await simulate({
    indexes: [{ ...validIndex, unique: false }],
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.listeners.length === 1,
    "Non-unique index blocks all notification scheduling"
  );

  result = await simulate({
    indexFailure: true,
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.listeners.length === 1,
    "Index lookup failure preserves API availability"
  );

  result = await simulate({
    enableCron: "false",
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.indexReads === 0 &&
    result.listeners.length === 1,
    "Master cron disablement overrides recovery flag"
  );

  result = await simulate({
    testMode: true,
    enableCron: "true",
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.indexReads === 0,
    "Test mode blocks all notification scheduling"
  );

  check(
    result.listeners.length === 1 &&
    result.listeners[0][1] === "127.0.0.1",
    "Test API binds exclusively to localhost"
  );

  result = await simulate({
    testMode: true,
    databaseName: "test",
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.listeners.length === 0 &&
    result.disconnects === 1 &&
    result.exits[0] === 1,
    "Unsafe test database blocks startup"
  );

  result = await simulate({
    connectionFailure: true,
    enableRecovery: "true",
  });

  check(
    result.scheduled.length === 0 &&
    result.recoveries.length === 0 &&
    result.listeners.length === 0 &&
    result.exits[0] === 1,
    "Database connection failure blocks startup"
  );

  result = await simulate({
    enableRecovery: "true",
  });

  result.state.indexes = [];

  for (const job of result.scheduled.slice(0, 6)) {
    await job.callback();
  }

  check(
    result.executions.length === 0,
    "Removed index blocks all six scheduled executions"
  );

  await result.scheduled[6].callback();

  check(
    result.errors.some(message =>
      message.includes(
        "[notification_recovery] Execution incomplete:"
      )
    ) &&
    result.exits.length === 0,
    "Periodic recovery handles safety gate rejection"
  );

  result = await simulate({
    enableRecovery: "true",
  });

  result.state.indexFailure = true;

  await result.scheduled[0].callback();
  await result.scheduled[5].callback();

  check(
    result.executions.length === 0 &&
    result.exits.length === 0,
    "Runtime index lookup failure blocks job and retry"
  );

  result = await simulate({
    retryFailure: true,
  });

  await result.scheduled[5].callback();

  check(
    result.errors.some(message =>
      message.includes("[email_retry] Scheduler failed:")
    ) &&
    result.exits.length === 0,
    "Retry scheduler handles rejected execution"
  );

  result = await simulate({
    coordinatorFailure: true,
  });

  await result.scheduled[0].callback();

  check(
    result.errors.some(message =>
      message.includes("[internal_cron] Execution failed:")
    ) &&
    result.exits.length === 0,
    "Coordinator exception does not terminate server"
  );

  result = await simulate({
    coordinatorIncomplete: true,
  });

  await result.scheduled[0].callback();

  check(
    result.errors.some(message =>
      message.includes("[internal_cron] Execution incomplete:")
    ) &&
    result.exits.length === 0,
    "Incomplete coordinator execution logged safely"
  );

  result = await simulate({
    enableRecovery: "true",
    recoveryFailure: true,
  });

  check(
    result.errors.some(message =>
      message.includes(
        "[notification_recovery] Execution failed: startup"
      )
    ) &&
    result.listeners.length === 1 &&
    result.exits.length === 0,
    "Startup recovery exception preserves API"
  );

  await result.scheduled[6].callback();

  check(
    result.errors.some(message =>
      message.includes(
        "[notification_recovery] Execution failed: internal_cron"
      )
    ) &&
    result.exits.length === 0,
    "Periodic recovery exception preserves API"
  );

  result = await simulate({
    enableRecovery: "true",
    recoveryResult: {
      success: false,
      status: "scan_incomplete",
    },
  });

  check(
    result.errors.some(message =>
      message.includes(
        "[notification_recovery] Execution incomplete:"
      )
    ) &&
    result.exits.length === 0,
    "Incomplete recovery logged without server exit"
  );

  for (const status of ["disabled", "already_running"]) {
    result = await simulate({
      enableRecovery: "true",
      recoveryResult: {
        success: false,
        status,
      },
    });

    check(
      result.errors.length === 0 &&
      result.exits.length === 0,
      `Recovery status ${status} handled without false error`
    );
  }

  result = await simulate({
    enableRecovery: "true",
  });

  result.env.ENABLE_NOTIFICATION_RECOVERY = "false";

  await result.scheduled[6].callback();

  check(
    result.recoveries.length === 1,
    "Periodic recovery rechecks enablement flag"
  );

  result = await simulate({
    enableRecovery: "true",
  });

  result.env.ENABLE_CRON = "false";

  await result.scheduled[0].callback();
  await result.scheduled[6].callback();

  check(
    result.executions.length === 0 &&
    result.recoveries.length === 1,
    "Coordinator and recovery wrappers recheck master flag"
  );

  check(
    result.errors.every(message =>
      !message.includes("Mock recovery failure") &&
      !message.includes("Mock coordinator failure")
    ),
    "Notification wrapper errors do not expose raw exceptions"
  );

  console.log(`\nALL ${passed} CHECKS PASSED`);
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
