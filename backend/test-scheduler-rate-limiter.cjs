const assert = require("node:assert/strict");
const express = require("express");

const schedulerRateLimiter = require(
  "./middleware/schedulerRateLimiter"
);

const app = express();

let passed = 0;
let handlerCalls = 0;

app.post(
  "/scheduler-test",
  schedulerRateLimiter,
  (req, res) => {
    handlerCalls++;

    if (req.headers.authorization !== "Bearer test-token") {
      return res.status(401).json({
        success: false,
      });
    }

    return res.status(200).json({
      success: true,
    });
  }
);

function pass(name) {
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

async function runTests() {
  let server;

  try {
    server = await new Promise((resolve, reject) => {
      const instance = app.listen(
        0,
        "127.0.0.1",
        () => resolve(instance)
      );

      instance.once("error", reject);
    });

    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/scheduler-test`;

    async function request(token, extraHeaders = {}) {
      return fetch(url, {
        method: "POST",
        headers: {
          ...(token
            ? { Authorization: `Bearer ${token}` }
            : {}),
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(5000),
      });
    }

    console.log("Isolated HTTP test server started");

    const first = await request("test-token");

    assert.equal(first.status, 200);
    pass("Valid request allowed");

    assert.equal(
      first.headers.has("ratelimit"),
      true
    );
    pass("Standard rate limit header present");

    assert.equal(
      first.headers.has("ratelimit-policy"),
      true
    );
    pass("Rate limit policy header present");

    assert.equal(
      first.headers.has("x-ratelimit-limit"),
      false
    );
    pass("Legacy rate limit headers disabled");

    const unauthorized = await request();

    assert.equal(unauthorized.status, 401);
    pass("Unauthorized request reaches authentication");

    for (let i = 0; i < 28; i++) {
      const response = await request("test-token");

      assert.equal(response.status, 200);
      await response.json();
    }

    assert.equal(handlerCalls, 30);
    pass("Exactly 30 requests permitted");

    const blocked = await request("test-token");

    assert.equal(blocked.status, 429);
    pass("Request 31 blocked");

    assert.equal(handlerCalls, 30);
    pass("Blocked request cannot reach handler");

    const body = await blocked.json();

    assert.deepEqual(body, {
      success: false,
      message: "Too many scheduler requests",
    });
    pass("Safe rate limit response returned");

    assert.equal(
      blocked.headers.get("cache-control"),
      "no-store"
    );
    pass("Blocked response caching disabled");

    assert.equal(
      blocked.headers.get("x-content-type-options"),
      "nosniff"
    );
    pass("Blocked response content sniffing disabled");

    assert.equal(
      Number(blocked.headers.get("retry-after")) > 0,
      true
    );
    pass("Retry-After header provided");

    const spoofed = await request("test-token", {
      "X-Forwarded-For": "203.0.113.10",
    });

    assert.equal(spoofed.status, 429);
    await spoofed.json();
    pass("Untrusted forwarded IP cannot bypass limit");

    const blockedUnauthorized = await request();

    assert.equal(blockedUnauthorized.status, 429);
    await blockedUnauthorized.json();
    pass("Unauthorized requests also blocked after limit");

    assert.equal(handlerCalls, 30);
    pass("No blocked requests reached execution handler");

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
