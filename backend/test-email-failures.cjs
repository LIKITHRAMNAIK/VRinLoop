const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.ENABLE_TEST_EMAIL = "true";
process.env.TEST_EMAIL_RECIPIENT = "test@example.com";
process.env.BREVO_API_KEY = "mock-api-key";
process.env.BREVO_SENDER_EMAIL = "sender@example.com";

const sendMail = require("./utils/sendMail");

const recipient = "test@example.com";

async function main() {
  let passed = 0;

  async function check(name, status, expected) {
    global.fetch = async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({
        messageId: "mock-message-id"
      }),
    });

    if (expected === "sent") {
      assert.equal(
        await sendMail(recipient, "Test", "<p>Test</p>"),
        true
      );
    } else {
      await assert.rejects(
        () => sendMail(recipient, "Test", "<p>Test</p>"),
        error =>
          error.deliveryState === expected &&
          error.httpStatus === status
      );
    }

    passed++;
    console.log("PASS:", name);
  }

  await check("Successful acceptance", 201, "sent");
  await check("Invalid request", 400, "failed");
  await check("Unauthorized API key", 401, "failed");
  await check("Forbidden request", 403, "failed");
  await check("Rate limit", 429, "retryable");
  await check("Server error", 500, "uncertain");
  await check("Service unavailable", 503, "uncertain");

  global.fetch = async () => {
    throw new Error("Simulated network timeout");
  };

  await assert.rejects(
    () => sendMail(recipient, "Test", "<p>Test</p>"),
    error => error.deliveryState === "uncertain"
  );

  passed++;
  console.log("PASS: Network timeout");

  await assert.rejects(
    () => sendMail("unauthorized@example.com", "Test", "Test"),
    error => error.deliveryState === "failed"
  );

  passed++;
  console.log("PASS: Unauthorized test recipient blocked");

  process.env.ENABLE_TEST_EMAIL = "false";

  global.fetch = async () => {
    throw new Error("Network must not be called");
  };

  assert.equal(
    await sendMail(recipient, "Test", "Test"),
    true
  );

  passed++;
  console.log("PASS: Disabled test email delivery");

  console.log(`ALL ${passed} TESTS PASSED`);
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
