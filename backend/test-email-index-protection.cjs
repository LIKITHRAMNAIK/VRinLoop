const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("node:assert/strict");

const source = fs.readFileSync(
  path.join(__dirname, "server.js"),
  "utf8"
);

// Extract only the index verification function.
const startMarker =
  "const verifyEmailReservationIndex = async () => {";

const endMarker =
  "// Start server only after database connection";

const start = source.indexOf(startMarker);
const end = source.indexOf(endMarker, start);

assert.ok(start >= 0, "Verification function not found");
assert.ok(end > start, "Function boundary not found");

const functionSource = source.slice(start, end);

const validIndex = {
  name: "unique_user_email_type_date",
  key: {
    user: 1,
    type: 1,
    date: 1,
  },
  unique: true,
};

let passed = 0;
let failed = 0;

async function verify(indexes, lookupError = false) {
  const context = vm.createContext({
    mongoose: {
      connection: {
        db: {
          collection(name) {
            assert.equal(name, "emaillogs");

            return {
              async indexes() {
                if (lookupError) {
                  throw new Error("Mock index lookup failure");
                }

                return indexes;
              },
            };
          },
        },
      },
    },

    console: {
      log() {},
      error() {},
    },
  });

  const script = new vm.Script(
    functionSource + "\nverifyEmailReservationIndex();"
  );

  return await script.runInContext(context);
}

async function test(name, indexes, expected, lookupError = false) {
  try {
    const result = await verify(indexes, lookupError);

    assert.equal(result, expected);

    passed++;
    console.log(`[PASS] ${name}`);
  } catch (error) {
    failed++;
    console.error(`[FAIL] ${name}: ${error.message}`);
  }
}

async function run() {
  console.log("Starting email index protection tests...");
  console.log("MongoDB connection: MOCKED");
  console.log("Real email delivery: DISABLED");
  console.log("");

  await test(
    "Correct compound unique index accepted",
    [validIndex],
    true
  );

  await test(
    "Missing required index rejected",
    [{ name: "_id_", key: { _id: 1 } }],
    false
  );

  await test(
    "Incorrect index name rejected",
    [{ ...validIndex, name: "incorrect_index" }],
    false
  );

  await test(
    "Incorrect field order rejected",
    [
      {
        ...validIndex,
        key: { type: 1, user: 1, date: 1 },
      },
    ],
    false
  );

  await test(
    "Non-unique index rejected",
    [{ ...validIndex, unique: false }],
    false
  );

  await test(
    "Sparse index rejected",
    [{ ...validIndex, sparse: true }],
    false
  );

  await test(
    "Partial index rejected",
    [
      {
        ...validIndex,
        partialFilterExpression: { status: "sent" },
      },
    ],
    false
  );

  await test(
    "TTL index rejected",
    [{ ...validIndex, expireAfterSeconds: 3600 }],
    false
  );

  await test(
    "Incorrect collation rejected",
    [{ ...validIndex, collation: { locale: "en" } }],
    false
  );

  await test(
    "Database index lookup failure handled safely",
    [],
    false,
    true
  );

  await test(
    "Incorrect index direction rejected",
    [
      {
        ...validIndex,
        key: { user: 1, type: 1, date: -1 },
      },
    ],
    false
  );

  await test(
    "Additional index field rejected",
    [
      {
        ...validIndex,
        key: { user: 1, type: 1, date: 1, status: 1 },
      },
    ],
    false
  );

  await test(
    "Valid index alongside default index accepted",
    [
      { name: "_id_", key: { _id: 1 } },
      validIndex,
    ],
    true
  );

  await test(
    "Explicit simple collation accepted",
    [{ ...validIndex, collation: { locale: "simple" } }],
    true
  );

  console.log("");
  console.log("========== TEST SUMMARY ==========");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total:  ${passed + failed}`);
  console.log("==================================");

  process.exitCode = failed > 0 ? 1 : 0;
}

run().catch((error) => {
  console.error("Test execution failed:", error.message);
  process.exitCode = 1;
});