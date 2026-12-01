const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
const originalEnv = { ...process.env };

const types = [
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
];

let state;
let calls;
let passed = 0;

function reset() {
  process.env.NODE_ENV = "production";
  process.env.ENABLE_CRON = "true";
  process.env.ENABLE_NOTIFICATION_RECOVERY = "true";

  state = {
    eligible: [...types],
    period: "current",
    gate: async () => true,
    finalize: async () => 0,
    execute: async (type, source, options) => ({
      type,
      source,
      periodKey: options.expectedPeriodKey,
      success: true,
      status: "completed",
    }),
  };

  calls = {
    gate: 0,
    finalize: 0,
    execute: [],
  };
}

Module._load = function(request, parent, isMain) {
  if (
    parent?.filename.endsWith(
      "notificationRecovery.js"
    )
  ) {
    if (request === "./notificationCoordinator") {
      return {
        executeNotificationJob: async (
          type,
          source,
          options
        ) => {
          calls.execute.push({
            type,
            source,
            options,
          });

          return state.execute(
            type,
            source,
            options
          );
        },
      };
    }

    if (
      request === "../utils/notificationJobLock"
    ) {
      return {
        finalizeExhaustedJobs: async () => {
          calls.finalize++;
          return state.finalize();
        },

        getJobIdentity: type => ({
          id: `${type}:${state.period}`,
          type,
          periodKey: state.period,
        }),
      };
    }

    if (
      request === "../utils/notificationSchedule"
    ) {
      return {
        getEligibleJobs: () => [
          ...state.eligible,
        ],

        isJobEligible: type =>
          state.eligible.includes(type),
      };
    }

    throw new Error(
      "Unexpected recovery dependency"
    );
  }

  return originalLoad.apply(this, arguments);
};

let recover;

try {
  recover = require(
    "./services/notificationRecovery"
  ).recoverMissedNotifications;

} finally {
  Module._load = originalLoad;
}

const run = (source = "startup") =>
  recover({
    source,

    verifyEmailReservationIndex: async () => {
      calls.gate++;
      return state.gate();
    },
  });

function noExecution() {
  assert.equal(calls.execute.length, 0);
}

async function test(name, fn) {
  reset();
  await fn();

  console.log(
    `PASS ${++passed}: ${name}`
  );
}

async function main() {

  await test("Invalid recovery source rejected", async () => {
    await assert.rejects(run("external_scheduler"));
    noExecution();
  });

  await test("Missing safety gate rejected", async () => {
    await assert.rejects(recover());
    noExecution();
  });

  await test("Test mode blocks recovery", async () => {
    process.env.NODE_ENV = "test";

    assert.equal((await run()).status, "disabled");
    assert.equal(calls.gate, 0);
    assert.equal(calls.finalize, 0);
    noExecution();
  });

  await test("Master cron disablement respected", async () => {
    process.env.ENABLE_CRON = "false";

    assert.equal((await run()).status, "disabled");
    noExecution();
  });

  await test("Missing recovery flag blocks execution", async () => {
    delete process.env.ENABLE_NOTIFICATION_RECOVERY;

    assert.equal((await run()).status, "disabled");
    noExecution();
  });

  await test("Disabled recovery flag respected", async () => {
    process.env.ENABLE_NOTIFICATION_RECOVERY = "false";

    assert.equal((await run()).status, "disabled");
    noExecution();
  });

  await test("Invalid safety gate result blocks recovery", async () => {
    state.gate = async () => false;

    assert.equal(
      (await run()).status,
      "safety_blocked"
    );

    assert.equal(calls.finalize, 0);
    noExecution();
  });

  await test("Safety gate exception fails closed", async () => {
    state.gate = async () => {
      throw new Error("Simulated failure");
    };

    assert.equal(
      (await run()).status,
      "recovery_error"
    );

    assert.equal(calls.finalize, 0);
    noExecution();
  });

  await test("Exhausted lock finalization failure blocks execution", async () => {
    state.finalize = async () => {
      throw new Error("Simulated failure");
    };

    assert.equal(
      (await run()).status,
      "recovery_error"
    );

    noExecution();
  });

  await test("No eligible jobs handled safely", async () => {
    state.eligible = [];

    const result = await run();

    assert.equal(result.success, true);
    assert.equal(result.eligibleJobs, 0);
    assert.equal(result.completed, 0);
    noExecution();
  });

  await test("All five eligible jobs executed", async () => {
    const result = await run();

    assert.equal(result.success, true);
    assert.equal(result.completed, 5);
    assert.equal(result.failed, 0);

    assert.deepEqual(
      calls.execute.map(item => item.type),
      types
    );
  });

  await test("Startup execution source preserved", async () => {
    await run();

    assert.ok(
      calls.execute.every(
        item => item.source === "startup"
      )
    );
  });

  await test("Periodic recovery source preserved", async () => {
    await run("internal_cron");

    assert.ok(
      calls.execute.every(
        item => item.source === "internal_cron"
      )
    );
  });

  await test("Only eligible jobs executed", async () => {
    state.eligible = ["due_today", "overdue"];

    const result = await run();

    assert.equal(result.completed, 2);

    assert.deepEqual(
      calls.execute.map(item => item.type),
      state.eligible
    );
  });

  await test("Exhausted lock count reported", async () => {
    state.finalize = async () => 3;

    const result = await run();

    assert.equal(result.exhaustedFinalized, 3);
    assert.equal(calls.finalize, 1);
  });

  await test("Safety gate checked before every job", async () => {
    await run();

    assert.equal(calls.gate, 6);
  });

  await test("Safety gate failure interrupts remaining jobs", async () => {
    state.gate = async () => calls.gate < 3;

    const result = await run();

    assert.equal(result.status, "safety_blocked");
    assert.equal(result.success, false);
    assert.equal(calls.execute.length, 1);
  });

  await test("Recovery disablement during safety check respected", async () => {
    state.gate = async () => {
      process.env.ENABLE_NOTIFICATION_RECOVERY = "false";
      return true;
    };

    assert.equal((await run()).status, "disabled");
    assert.equal(calls.finalize, 0);
    noExecution();
  });

  await test("Recovery disablement during scan respected", async () => {
    state.execute = async (type, source, options) => {
      process.env.ENABLE_NOTIFICATION_RECOVERY = "false";

      return {
        type,
        periodKey: options.expectedPeriodKey,
        success: true,
        status: "completed",
      };
    };

    assert.equal((await run()).status, "disabled");
    assert.equal(calls.execute.length, 1);
  });

  await test("Unavailable locks skipped", async () => {
    state.execute = async type => ({
      type,
      periodKey: "current",
      success: true,
      status: "not_acquired",
    });

    const result = await run();

    assert.equal(result.skipped, 5);
    assert.equal(result.completed, 0);
    assert.equal(result.failed, 0);
  });

  await test("Not due jobs skipped", async () => {
    state.execute = async type => ({
      type,
      periodKey: "current",
      success: true,
      status: "not_due",
    });

    assert.equal((await run()).skipped, 5);
  });

  await test("Incomplete job does not stop remaining jobs", async () => {
    state.execute = async type => ({
      type,
      periodKey: "current",
      success: type !== "due_today",
      status:
        type === "due_today"
          ? "failed"
          : "completed",
    });

    const result = await run();

    assert.equal(result.status, "scan_incomplete");
    assert.equal(result.failed, 1);
    assert.equal(result.completed, 4);
  });

  await test("Job exception does not stop remaining jobs", async () => {
    state.execute = async type => {
      if (type === "due_today") {
        throw new Error("Simulated failure");
      }

      return {
        type,
        periodKey: "current",
        success: true,
        status: "completed",
      };
    };

    const result = await run();

    assert.equal(result.failed, 1);
    assert.equal(result.completed, 4);
  });

  await test("Wrong job type rejected", async () => {
    state.execute = async () => ({
      type: "invalid",
      periodKey: "current",
      success: true,
      status: "completed",
    });

    assert.equal((await run()).failed, 5);
  });

  await test("Wrong execution period rejected", async () => {
    state.execute = async type => ({
      type,
      periodKey: "wrong",
      success: true,
      status: "completed",
    });

    assert.equal((await run()).failed, 5);
  });

  await test("Expected period passed to coordinator", async () => {
    await run();

    assert.ok(
      calls.execute.every(
        item =>
          item.options.expectedPeriodKey === "current"
      )
    );
  });

  await test("Period rollover before execution blocks jobs", async () => {
    state.gate = async () => {
      if (calls.gate > 1) {
        state.period = "next";
      }

      return true;
    };

    const result = await run();

    assert.equal(result.skipped, 5);
    noExecution();
  });

  await test("Coordinator period change handled safely", async () => {
    state.execute = async type => ({
      type,
      periodKey: "next",
      success: false,
      status: "period_changed",
    });

    const result = await run();

    assert.equal(result.skipped, 5);
    assert.equal(result.failed, 0);
  });

  await test("Eligibility rechecked before execution", async () => {
    state.gate = async () => {
      if (calls.gate > 1) {
        state.eligible = [];
      }

      return true;
    };

    assert.equal((await run()).skipped, 5);
    noExecution();
  });

  await test("Overlapping recovery scans blocked", async () => {
    let release;

    state.gate = () =>
      new Promise(resolve => {
        release = resolve;
      });

    const first = run();

    try {
      const second = await run();

      assert.equal(
        second.status,
        "already_running"
      );

    } finally {
      state.gate = async () => true;
      release(true);
      await first;
    }
  });

  await test("Recovery jobs execute sequentially", async () => {
    let active = 0;
    let maxActive = 0;

    state.execute = async type => {
      active++;
      maxActive = Math.max(maxActive, active);

      await new Promise(
        resolve => setImmediate(resolve)
      );

      active--;

      return {
        type,
        periodKey: "current",
        success: true,
        status: "completed",
      };
    };

    assert.equal((await run()).completed, 5);
    assert.equal(maxActive, 1);
  });

  await test("Recovery guard released after failure", async () => {
    state.gate = async () => {
      throw new Error("Simulated failure");
    };

    assert.equal(
      (await run()).status,
      "recovery_error"
    );

    state.gate = async () => true;

    assert.equal(
      (await run()).status,
      "scan_completed"
    );
  });

  await test("Sensitive error details excluded from result", async () => {
    state.execute = async () => {
      throw new Error("PRIVATE_TEST_MARKER");
    };

    const result = await run();

    assert.equal(result.failed, 5);

    assert.ok(
      !JSON.stringify(result).includes(
        "PRIVATE_TEST_MARKER"
      )
    );
  });

  console.log(`ALL ${passed} TESTS PASSED`);
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const key of [
      "NODE_ENV",
      "ENABLE_CRON",
      "ENABLE_NOTIFICATION_RECOVERY",
    ]) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
  });
