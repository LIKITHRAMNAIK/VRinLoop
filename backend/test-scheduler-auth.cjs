const assert = require("node:assert/strict");
const schedulerAuth = require("./middleware/schedulerAuth");

const SECRET = "a".repeat(64);
const WRONG_SECRET = "b".repeat(64);

const envKeys = [
  "NODE_ENV",
  "ENABLE_CRON",
  "ENABLE_EXTERNAL_SCHEDULER",
  "SCHEDULER_SECRET",
];

const originalEnv = Object.fromEntries(
  envKeys.map(key => [key, process.env[key]])
);

let passed = 0;

function resetEnv() {
  process.env.NODE_ENV = "production";
  process.env.ENABLE_CRON = "true";
  process.env.ENABLE_EXTERNAL_SCHEDULER = "true";
  process.env.SCHEDULER_SECRET = SECRET;
}

function request(authorization, rawHeaders) {
  const req = {
    headers: {},
    rawHeaders: rawHeaders ?? (
      authorization === undefined
        ? []
        : ["Authorization", authorization]
    ),
  };

  if (authorization !== undefined) {
    req.headers.authorization = authorization;
  }

  const result = {
    status: 200,
    nextCalls: 0,
    headers: {},
    body: null,
  };

  const res = {
    setHeader(name, value) {
      result.headers[name] = value;
    },
    status(code) {
      result.status = code;
      return this;
    },
    json(body) {
      result.body = body;
      return this;
    },
  };

  schedulerAuth(req, res, () => {
    result.nextCalls++;
  });

  return result;
}

function check(name, callback) {
  resetEnv();
  callback();
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

function rejected(result, status = 401) {
  assert.equal(result.status, status);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.body.success, false);
  assert.equal(
    result.body.message,
    status === 401 ? "Unauthorized" : "Scheduler unavailable"
  );
}

try {
  check("Correct secret accepted", () => {
    const result = request(`Bearer ${SECRET}`);
    assert.equal(result.nextCalls, 1);
    assert.equal(result.status, 200);
  });

  check("Missing authorization rejected", () => {
    rejected(request());
  });

  check("Incorrect secret rejected", () => {
    rejected(request(`Bearer ${WRONG_SECRET}`));
  });

  check("Empty authorization rejected", () => {
    rejected(request(""));
  });

  check("Short secret rejected", () => {
    rejected(request(`Bearer ${"a".repeat(63)}`));
  });

  check("Long secret rejected", () => {
    rejected(request(`Bearer ${"a".repeat(65)}`));
  });

  check("Non-hex secret rejected", () => {
    rejected(request(`Bearer ${"z".repeat(64)}`));
  });

  check("Uppercase secret rejected", () => {
    rejected(request(`Bearer ${"A".repeat(64)}`));
  });

  check("Incorrect authentication scheme rejected", () => {
    rejected(request(`Basic ${SECRET}`));
  });

  check("Extra whitespace rejected", () => {
    rejected(request(`Bearer  ${SECRET}`));
  });

  check("Trailing whitespace rejected", () => {
    rejected(request(`Bearer ${SECRET} `));
  });

  check("JWT-style token rejected", () => {
    rejected(request("Bearer abc.def.ghi"));
  });

  check("Duplicate authorization headers rejected", () => {
    rejected(request(`Bearer ${SECRET}`, [
      "Authorization", `Bearer ${SECRET}`,
      "Authorization", `Bearer ${SECRET}`,
    ]));
  });

  check("Mixed-case duplicate headers rejected", () => {
    rejected(request(`Bearer ${SECRET}`, [
      "Authorization", `Bearer ${SECRET}`,
      "authorization", `Bearer ${WRONG_SECRET}`,
    ]));
  });

  check("Single lowercase header name accepted", () => {
    const result = request(`Bearer ${SECRET}`, [
      "authorization", `Bearer ${SECRET}`,
    ]);
    assert.equal(result.nextCalls, 1);
  });

  check("Missing server secret blocks execution", () => {
    delete process.env.SCHEDULER_SECRET;
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Malformed server secret blocks execution", () => {
    process.env.SCHEDULER_SECRET = "invalid";
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Non-hex server secret blocks execution", () => {
    process.env.SCHEDULER_SECRET = "z".repeat(64);
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Test environment blocks execution", () => {
    process.env.NODE_ENV = "test";
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Disabled cron blocks execution", () => {
    process.env.ENABLE_CRON = "false";
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Disabled external scheduler blocks execution", () => {
    process.env.ENABLE_EXTERNAL_SCHEDULER = "false";
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Missing enable flag blocks execution", () => {
    delete process.env.ENABLE_EXTERNAL_SCHEDULER;
    rejected(request(`Bearer ${SECRET}`), 503);
  });

  check("Response caching disabled", () => {
    const result = request(`Bearer ${SECRET}`);
    assert.equal(result.headers["Cache-Control"], "no-store");
  });

  check("Content sniffing disabled", () => {
    const result = request(`Bearer ${SECRET}`);
    assert.equal(
      result.headers["X-Content-Type-Options"],
      "nosniff"
    );
  });

  check("Rejected response does not expose secrets", () => {
    const result = request(`Bearer ${WRONG_SECRET}`);
    const response = JSON.stringify(result.body);

    assert.equal(response.includes(SECRET), false);
    assert.equal(response.includes(WRONG_SECRET), false);
    assert.equal(result.nextCalls, 0);
  });

  console.log(`ALL ${passed} TESTS PASSED`);

} catch (error) {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;

} finally {
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
}
