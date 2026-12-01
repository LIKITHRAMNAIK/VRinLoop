const assert = require("node:assert/strict");
const express = require("express");
const { gzipSync } = require("node:zlib");

const SECRET = "a".repeat(64);

process.env.NODE_ENV = "production";
process.env.ENABLE_CRON = "true";
process.env.ENABLE_EXTERNAL_SCHEDULER = "true";
process.env.SCHEDULER_SECRET = SECRET;
process.env.ENABLE_TEST_EMAIL = "false";

let passed = 0;
let executionCalls = 0;
let indexChecks = 0;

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

      return {
        type,
        success: true,
        status: "completed",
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
    const app = express();

    app.use(
      "/api/scheduler",
      createSchedulerRouter({
        async verifyEmailReservationIndex() {
          indexChecks++;
          return true;
        },
      })
    );

    // Simulate the existing global application parser.
    // It must run after the scheduler router.
    app.use(express.json());

    app.post("/normal-api-test", (req, res) => {
      res.json({
        success: true,
        length: req.body.value.length,
      });
    });

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(
        0,
        "127.0.0.1",
        () => resolve(instance)
      );

      instance.once("error", reject);
    });

    const baseUrl =
      `http://127.0.0.1:${server.address().port}`;

    const url = baseUrl + "/api/scheduler/run";

    async function request({
      body = '{"type":"due_today"}',
      token = SECRET,
      contentType = "application/json",
      encoding,
    } = {}) {
      const headers = {};

      if (contentType !== null) {
        headers["Content-Type"] = contentType;
      }

      if (token !== null) {
        headers.Authorization = `Bearer ${token}`;
      }

      if (encoding) {
        headers["Content-Encoding"] = encoding;
      }

      const response = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(5000),
      });

      return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
      };
    }

    async function blocked(options, status, name) {
      const beforeExecution = executionCalls;
      const beforeIndex = indexChecks;

      const result = await request(options);

      assert.equal(result.status, status);
      assert.equal(result.body.success, false);
      assert.equal(executionCalls, beforeExecution);
      assert.equal(indexChecks, beforeIndex);

      assert.equal(
        result.headers.get("cache-control"),
        "no-store"
      );

      assert.equal(
        result.headers.get("x-content-type-options"),
        "nosniff"
      );

      pass(name);

      return result;
    }

    await blocked(
      { body: '{"type":' },
      400,
      "Malformed JSON rejected"
    );

    await blocked(
      { body: '{"type":"due_today",}' },
      400,
      "Invalid JSON syntax rejected"
    );

    await blocked(
      { body: "" },
      400,
      "Empty JSON body rejected"
    );

    await blocked(
      { body: "null" },
      400,
      "Null JSON rejected"
    );

    await blocked(
      { body: '"due_today"' },
      400,
      "Primitive JSON rejected"
    );

    await blocked(
      { body: '["due_today"]' },
      400,
      "Array JSON rejected"
    );

    await blocked(
      { body: " ".repeat(2048) },
      413,
      "Oversized JSON body rejected"
    );

    const validBody = '{"type":"due_today"}';

    const boundaryBody =
      validBody +
      " ".repeat(1024 - Buffer.byteLength(validBody));

    const boundary = await request({
      body: boundaryBody,
    });

    assert.equal(boundary.status, 200);
    pass("Exactly 1024 bytes accepted");

    await blocked(
      { body: boundaryBody + " " },
      413,
      "1025-byte request rejected"
    );

    await blocked(
      {
        body: gzipSync(validBody),
        encoding: "gzip",
      },
      415,
      "Compressed JSON rejected"
    );

    await blocked(
      { encoding: "unsupported" },
      415,
      "Unsupported content encoding rejected"
    );

    await blocked(
      {
        contentType:
          "application/json; charset=iso-8859-1",
      },
      415,
      "Unsupported character encoding rejected"
    );

    await blocked(
      { contentType: "text/plain" },
      415,
      "Non-JSON content type rejected"
    );

    await blocked(
      { contentType: null },
      415,
      "Missing JSON content type rejected"
    );

    await blocked(
      {
        token: null,
        body: '{"type":',
      },
      401,
      "Authentication precedes malformed JSON parsing"
    );

    await blocked(
      {
        token: "b".repeat(64),
        body: " ".repeat(2048),
      },
      401,
      "Authentication precedes body size validation"
    );

    await blocked(
      {
        token: null,
        body: gzipSync(validBody),
        encoding: "gzip",
      },
      401,
      "Authentication precedes decompression checks"
    );

    const privateMarker = "PRIVATE_TEST_MARKER";

    const malformed = await blocked(
      {
        body: `{"type":"${privateMarker}`,
      },
      400,
      "Malformed private input safely rejected"
    );

    assert.equal(
      JSON.stringify(malformed.body).includes(privateMarker),
      false
    );

    assert.equal(
      JSON.stringify(malformed.body).includes(SECRET),
      false
    );

    pass("Parser response does not expose private input");

    const valid = await request();

    assert.equal(valid.status, 200);
    assert.equal(valid.body.status, "completed");

    pass("Valid JSON executes successfully");

    assert.equal(executionCalls, 2);
    assert.equal(indexChecks, 2);

    pass("Rejected requests never reach execution or database");

    const normal = await fetch(
      baseUrl + "/normal-api-test",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          value: "x".repeat(2048),
        }),
        signal: AbortSignal.timeout(5000),
      }
    );

    assert.equal(normal.status, 200);
    assert.equal((await normal.json()).length, 2048);

    pass("Normal API body limit remains unaffected");

    console.log(`ALL ${passed} TESTS PASSED`);

  } finally {
    if (server) {
      server.closeAllConnections();

      await new Promise(resolve => {
        server.close(resolve);
      });

      console.log("Isolated HTTP test server closed");
    }
  }
}

runTests().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
