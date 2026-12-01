const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  "./controllers/feedbackController.js",
  "utf8"
);

const owner = {
  _id: "OWNER-A",
  name: "<script>NAME</script>",
  email: "owner-a@example.invalid"
};

let userExists;
let databaseFailure;
let emailFailure;
let emailResult;
let saved;
let emails;
let deleted;
let lookups;

function reset() {
  userExists = true;
  databaseFailure = false;
  emailFailure = false;
  emailResult = true;
  saved = [];
  emails = [];
  deleted = [];
  lookups = [];
}

const mocks = {
  "../models/User": {
    findById(id) {
      lookups.push(id);

      return {
        select: async () => userExists ? owner : null
      };
    }
  },

  "../models/Feedback": {
    async create(data) {
      if (databaseFailure) {
        throw new Error("Mock database failure");
      }

      saved.push(data);
      return data;
    }
  },

  "../utils/sendMail": async (...args) => {
    emails.push(args);

    if (emailFailure) {
      throw new Error("Mock email failure");
    }

    return emailResult;
  },

  "fs/promises": {
    async unlink(filePath) {
      deleted.push(filePath);
    }
  }
};

const context = {
  exports: {},
  require(name) {
    assert.ok(
      Object.hasOwn(mocks, name),
      "Unexpected dependency: " + name
    );

    return mocks[name];
  },
  console: {
    log() {},
    error() {}
  }
};

vm.runInNewContext(source, context);

const submitFeedback = context.exports.submitFeedback;

const validBody = {
  subject: "Test feedback",
  type: "Bug Report",
  message: "Test message",
  rating: "4"
};

const screenshot = {
  filename: "test-screenshot.png",
  path: "MOCK/test-screenshot.png"
};

async function submit(body = {}, file = undefined) {
  const req = {
    user: { id: owner._id },
    body: { ...validBody, ...body },
    file
  };

  const result = {};

  const res = {
    status(code) {
      result.status = code;
      return this;
    },
    json(data) {
      result.body = data;
      return this;
    }
  };

  await submitFeedback(req, res);
  return result;
}

let passed = 0;

async function check(name, fn) {
  reset();
  await fn();
  passed++;
  console.log("PASS " + passed + ": " + name);
}

async function main() {
  console.log("Database operations: MOCKED");
  console.log("Email delivery: MOCKED");
  console.log("File deletion: MOCKED");

  await check("Valid feedback saved", async () => {
    const result = await submit();
    assert.equal(result.status, 200);
    assert.equal(saved.length, 1);
    assert.equal(emails.length, 1);
  });

  await check("Authenticated owner enforced", async () => {
    await submit({
      user: "OWNER-B",
      name: "Fake name",
      email: "other@example.invalid"
    });

    assert.equal(lookups[0], owner._id);
    assert.equal(saved[0].user, owner._id);
    assert.equal(saved[0].name, owner.name);
    assert.equal(saved[0].email, owner.email);
  });

  await check("Administrator recipient", async () => {
    await submit();

    assert.equal(
      emails[0][0],
      "likithramnaik123@gmail.com"
    );
  });

  await check("Correct email subject", async () => {
    await submit();

    assert.equal(
      emails[0][1],
      "VRinLoop Feedback - Bug Report"
    );
  });

  await check("Numeric rating display", async () => {
    await submit();
    assert.equal(saved[0].rating, 4);
    assert.ok(emails[0][2].includes("4/5"));
  });

  await check("Default rating", async () => {
    await submit({ rating: undefined });
    assert.equal(saved[0].rating, 5);
  });

  await check("Zero rating accepted", async () => {
    await submit({ rating: "0" });
    assert.equal(saved[0].rating, 0);
  });

  await check("HTML injection escaped", async () => {
    await submit({
      subject: "<script>SUBJECT</script>",
      message: "<script>MESSAGE</script>"
    });

    const html = emails[0][2];

    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;NAME"));
    assert.ok(html.includes("&lt;script&gt;SUBJECT"));
    assert.ok(html.includes("&lt;script&gt;MESSAGE"));
  });

  await check("Screenshot attachment passed correctly", async () => {
    await submit({}, screenshot);

    assert.equal(saved[0].image, screenshot.filename);
    assert.equal(emails[0][3], screenshot);
    assert.ok(
      emails[0][2].includes(
        "Screenshot attached to this email"
      )
    );

    assert.equal(deleted.length, 0);
  });

  await check("No screenshot handled correctly", async () => {
    await submit();

    assert.equal(saved[0].image, "");
    assert.equal(emails[0][3], undefined);
  });

  const invalidCases = [
    ["Empty subject", { subject: "" }],
    ["Oversized subject", { subject: "x".repeat(201) }],
    ["Invalid category", { type: "Invalid" }],
    ["Empty message", { message: " " }],
    ["Oversized message", { message: "x".repeat(5001) }],
    ["Negative rating", { rating: -1 }],
    ["Rating above maximum", { rating: 6 }],
    ["Fractional rating", { rating: 2.5 }],
    ["Invalid rating string", { rating: "abc" }],
    ["Null rating", { rating: null }],
    ["Boolean rating", { rating: true }]
  ];

  for (const [name, body] of invalidCases) {
    await check(name + " rejected", async () => {
      const result = await submit(body, screenshot);

      assert.equal(result.status, 400);
      assert.equal(saved.length, 0);
      assert.equal(emails.length, 0);
      assert.equal(deleted.length, 1);
      assert.equal(deleted[0], screenshot.path);
    });
  }

  await check("Missing user rejected", async () => {
    userExists = false;

    const result = await submit({}, screenshot);

    assert.equal(result.status, 401);
    assert.equal(saved.length, 0);
    assert.equal(emails.length, 0);
    assert.equal(deleted.length, 1);
  });

  await check("Database failure handled safely", async () => {
    databaseFailure = true;

    const result = await submit({}, screenshot);

    assert.equal(result.status, 500);
    assert.equal(emails.length, 0);
    assert.equal(deleted.length, 0);
  });

  await check("Email exception preserves saved feedback", async () => {
    emailFailure = true;

    const result = await submit({}, screenshot);

    assert.equal(result.status, 200);
    assert.equal(saved.length, 1);
    assert.equal(deleted.length, 0);
  });

  await check("Unsuccessful email preserves feedback", async () => {
    emailResult = false;

    const result = await submit({}, screenshot);

    assert.equal(result.status, 200);
    assert.equal(saved.length, 1);
    assert.equal(deleted.length, 0);
  });

  console.log("\nALL " + passed + " CHECKS PASSED");
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
