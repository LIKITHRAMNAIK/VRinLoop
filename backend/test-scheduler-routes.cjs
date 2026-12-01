const assert = require("node:assert/strict");
const express = require("express");

const SECRET = "a".repeat(64);

process.env.NODE_ENV = "production";
process.env.ENABLE_CRON = "true";
process.env.ENABLE_EXTERNAL_SCHEDULER = "true";
process.env.SCHEDULER_SECRET = SECRET;
process.env.ENABLE_TEST_EMAIL = "false";

let passed = 0;
let executionCalls = 0;
let indexChecks = 0;
let indexVerified = true;
let indexError = false;
let executionError = false;
let executionStatus = "completed";
let executionSuccess = true;
let wrongType = false;

// Replace coordinator before loading scheduler routes.
// No actual cron, database or email modules are loaded.
const coordinatorPath = require.resolve(
  "./services/notificationCoordinator"
);

require.cache[coordinatorPath] = {
  id: coordinatorPath,
  filename: coordinatorPath,
  loaded: true,
  exports: {
    async executeNotificationJob(type, source) {
      executionCalls++;

      assert.equal(source, "external_scheduler");

      if (executionError) {
        throw new Error("Simulated execution error");
      }

      return {
        type: wrongType ? "invalid" : type,
        success: executionSuccess,
        status: executionStatus,
        privateData: "PRIVATE_TEST_MARKER",
      };
    },
  },
};

const createSchedulerRouter = require(
  "./routes/schedulerRoutes"
);

function pass(name) {
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

async function runTests() {
  let server;

  try {
    assert.throws(
      () => createSchedulerRouter(),
      /safety gate required/
    );
    pass("Missing database safety gate rejected");

    const app = express();

    // Scheduler route handles its own JSON parsing.

    app.use(
      "/api/scheduler",
      createSchedulerRouter({
        async verifyEmailReservationIndex() {
          indexChecks++;

          if (indexError) {
            throw new Error("Simulated database error");
          }

          return indexVerified;
        },
      })
    );

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(
        0,
        "127.0.0.1",
        () => resolve(instance)
      );

      instance.once("error", reject);
    });

    const url =
      `http://127.0.0.1:${server.address().port}` +
      "/api/scheduler/run";

    async function request({
      method = "POST",
      body = { type: "due_today" },
      token = SECRET,
      contentType = "application/json",
      query = "",
    } = {}) {
      const headers = {
        "Content-Type": contentType,
      };

      if (token !== null) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch(url + query, {
        method,
        headers,
        ...(method === "GET" || method === "HEAD"
          ? {}
          : {
              body: contentType === "application/json"
                ? JSON.stringify(body)
                : String(body),
            }),
        signal: AbortSignal.timeout(5000),
      });

      return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
      };
    }

    async function blocked(options, expectedStatus, name) {
      const before = executionCalls;
      const result = await request(options);

      assert.equal(result.status, expectedStatus);
      assert.equal(executionCalls, before);

      pass(name);
    }

    console.log("Isolated scheduler HTTP server started");

    await blocked(
      { token: null },
      401,
      "Missing authorization blocked"
    );

    await blocked(
      { token: "b".repeat(64) },
      401,
      "Invalid secret blocked"
    );

    assert.equal(indexChecks, 0);
    pass("Unauthorized requests cannot reach database gate");

    await blocked(
      { method: "GET" },
      405,
      "GET execution blocked"
    );

    await blocked(
      { method: "PUT" },
      405,
      "PUT execution blocked"
    );

    await blocked(
      { query: "?userId=another-user" },
      400,
      "Query parameters rejected"
    );

    await blocked(
      { contentType: "text/plain" },
      415,
      "Non-JSON request rejected"
    );

    await blocked(
      { body: {} },
      400,
      "Missing notification type rejected"
    );

    await blocked(
      { body: [] },
      400,
      "Array request rejected"
    );

    await blocked(
      { body: { type: "unknown" } },
      400,
      "Unknown notification type rejected"
    );

    await blocked(
      { body: { type: 123 } },
      400,
      "Non-string notification type rejected"
    );

    await blocked(
      {
        body: {
          type: "due_today",
          userId: "another-user",
        },
      },
      400,
      "User-supplied account ID rejected"
    );

    await blocked(
      {
        body: {
          type: "due_today",
          recipient: "test@example.com",
        },
      },
      400,
      "User-supplied recipient rejected"
    );

    await blocked(
      {
        body: {
          type: "due_today",
          runDate: "2026-12-01",
        },
      },
      400,
      "User-supplied execution date rejected"
    );

    await blocked(
      {
        body: {
          type: "due_today",
          source: "startup",
        },
      },
      400,
      "User-supplied execution source rejected"
    );

    assert.equal(indexChecks, 0);
    pass("Invalid requests cannot reach database gate");

    indexVerified = false;

    await blocked(
      {},
      503,
      "Invalid email reservation index blocks execution"
    );

    indexVerified = true;
    indexError = true;

    await blocked(
      {},
      503,
      "Database verification exception fails closed"
    );

    indexError = false;

    for (const type of [
      "due_today",
      "due_tomorrow",
      "overdue",
      "weekly_upcoming",
      "monthly_statement",
    ]) {
      const result = await request({
        body: { type },
      });

      assert.equal(result.status, 200);

      assert.deepEqual(result.body, {
        success: true,
        type,
        status: "completed",
      });

      pass(`${type} accepted with restricted response`);
    }

    executionStatus = "not_due";

    let result = await request();

    assert.equal(result.status, 200);
    assert.equal(result.body.status, "not_due");

    pass("Not-due execution handled correctly");

    executionStatus = "not_acquired";

    result = await request();

    assert.equal(result.status, 409);
    assert.equal(result.body.success, false);

    pass("Unavailable lock handled correctly");

    executionStatus = "failed";
    executionSuccess = false;

    result = await request();

    assert.equal(result.status, 503);
    assert.equal(result.body.success, false);

    pass("Failed execution cannot report success");

    executionError = true;

    result = await request();

    assert.equal(result.status, 503);

    pass("Coordinator exception handled safely");

    executionError = false;
    executionSuccess = true;
    executionStatus = "completed";
    wrongType = true;

    result = await request();

    assert.equal(result.status, 503);

    pass("Invalid coordinator result rejected");

    wrongType = false;

    result = await request();

    assert.equal(result.status, 200);

    const responseText = JSON.stringify(result.body);

    assert.equal(
      responseText.includes("PRIVATE_TEST_MARKER"),
      false
    );

    assert.equal(responseText.includes(SECRET), false);

    pass("Private coordinator data and secret not exposed");

    assert.equal(
      result.headers.get("cache-control"),
      "no-store"
    );

    pass("Scheduler response caching disabled");

    console.log(`ALL ${passed} TESTS PASSED`);

  } finally {
    if (server) {
      server.closeAllConnections();

      await new Promise(resolve => {
        server.close(resolve);
      });

      console.log("Isolated scheduler HTTP server closed");
    }
  }
}

runTests().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
