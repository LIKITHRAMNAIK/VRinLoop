process.env.NODE_ENV = "test";

const env = require("dotenv").config({
  path: ".env.test",
  override: true,
  quiet: true
});

if (env.error) {
  throw new Error("Test environment could not be loaded");
}

process.env.NODE_ENV = "test";
process.env.ENABLE_CRON = "false";
process.env.ENABLE_TEST_EMAIL = "false";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const User = require("./models/User");
const Transaction = require("./models/Transaction");

const uri = new URL(process.env.MONGO_URI);

if (
  !["mongodb:", "mongodb+srv:"].includes(uri.protocol) ||
  decodeURIComponent(uri.username) !== "vrinloop_test_user" ||
  uri.pathname !== "/vrinloop_test"
) {
  throw new Error("Unsafe database configuration");
}

const BASE = "http://127.0.0.1:5000";
const API = BASE + "/api/transactions";

const runId = crypto.randomUUID();
const idA = new mongoose.Types.ObjectId();
const idB = new mongoose.Types.ObjectId();

const emailA = `isolation-a-${runId}@example.invalid`;
const emailB = `isolation-b-${runId}@example.invalid`;

const password = crypto.randomBytes(24).toString("hex");

const markerA = `ISOLATION-A-${runId}`;
const markerB = `ISOLATION-B-${runId}`;

let passed = 0;
let databaseVerified = false;
let fixturesStarted = false;

const check = (condition, label) => {
  assert.ok(condition, label);
  passed++;
  console.log(`[PASS ${passed}] ${label}`);
};

const request = async (
  method,
  url,
  token,
  body
) => {
  const headers = {
    "Content-Type": "application/json"
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {})
  });

  const data = await response.json();

  return {
    status: response.status,
    data
  };
};

const login = async (email, expectedId) => {
  const result = await request(
    "POST",
    BASE + "/api/auth/login",
    null,
    { email, password }
  );

  assert.equal(result.status, 200);
  assert.equal(result.data.success, true);
  assert.ok(result.data.token);
  assert.equal(
    String(result.data.user._id || result.data.user.id),
    String(expectedId)
  );

  return result.data.token;
};

const notifications = {
  dueToday: false,
  dueTomorrow: false,
  weeklyUpcoming: false,
  overdueReminder: false,
  monthlyStatement: false
};

const makeTransaction = (
  user,
  name,
  principal
) => ({
  user,
  person_name: name,
  transaction_type: "rotation",
  type: "incoming",
  principal_amount: principal,
  base_interest: 0,
  start_date: new Date("2026-12-01"),
  due_date: new Date("2026-12-15"),
  status: "pending"
});

async function main() {
  try {
    await mongoose.connect(
      process.env.MONGO_URI,
      {
        autoIndex: false,
        autoCreate: false
      }
    );

    assert.equal(
      mongoose.connection.db.databaseName,
      "vrinloop_test"
    );

    databaseVerified = true;

    console.log("Isolated database verified.");

    const hashedPassword = await bcrypt.hash(
      password,
      10
    );

    fixturesStarted = true;

    await User.create([
      {
        _id: idA,
        name: markerA,
        email: emailA,
        phone: "0000000001",
        password: hashedPassword,
        notifications
      },
      {
        _id: idB,
        name: markerB,
        email: emailB,
        phone: "0000000002",
        password: hashedPassword,
        notifications
      }
    ]);

    const txA = await Transaction.create(
      makeTransaction(idA, markerA, 1111)
    );

    const txB = await Transaction.create(
      makeTransaction(idB, markerB, 9999)
    );

    const loanB = await Transaction.create({
      ...makeTransaction(idB, markerB + "-LOAN", 6000),
      transaction_type: "loan",
      type: "outgoing",
      loan_duration: 6,
      emi_amount: 1000,
      completed_emi: 0,
      remaining_emi: 6,
      remaining_balance: 6000
    });

    const victimBefore = await Transaction.find({
      user: idB
    }).sort({ _id: 1 }).lean();

    const tokenA = await login(emailA, idA);
    const tokenB = await login(emailB, idB);

    check(
      Boolean(tokenA && tokenB),
      "Both temporary accounts authenticated"
    );

    let result = await request("GET", API);

    check(
      result.status === 401,
      "Unauthenticated access blocked"
    );

    result = await request(
      "GET", API, "invalid-token"
    );

    check(
      result.status === 401,
      "Invalid token rejected"
    );

    result = await request("GET", API, tokenA);

    check(
      result.status === 200 &&
      Array.isArray(result.data) &&
      result.data.length === 1 &&
      String(result.data[0]._id) === String(txA._id),
      "User A can access only own transactions"
    );

    result = await request("GET", API, tokenB);

    check(
      result.status === 200 &&
      Array.isArray(result.data) &&
      result.data.length === 2 &&
      result.data.every(
        tx => String(tx.user) === String(idB)
      ),
      "User B can access only own transactions"
    );

    result = await request(
      "GET",
      API + "?user=" + idB,
      tokenA
    );

    check(
      result.status === 200 &&
      Array.isArray(result.data) &&
      result.data.length === 1 &&
      String(result.data[0]._id) === String(txA._id),
      "Query parameter cannot override ownership"
    );

    result = await request(
      "GET", API + "/dashboard", tokenA
    );

    check(
      result.status === 200 &&
      result.data.principal === 1111 &&
      result.data.incoming === 1111 &&
      result.data.outgoing === 0,
      "User A dashboard totals isolated"
    );

    result = await request(
      "GET", API + "/dashboard", tokenB
    );

    check(
      result.status === 200 &&
      result.data.principal === 9999 &&
      result.data.incoming === 9999,
      "User B dashboard totals isolated"
    );

    result = await request(
      "GET",
      API + "/range?start=2026-12-01&end=2026-12-31",
      tokenA
    );

    check(
      result.status === 200 &&
      result.data.count === 1 &&
      result.data.incoming === 1111 &&
      result.data.outgoing === 0,
      "Date-range financial summary isolated"
    );

    const ownPerson = await request(
      "GET",
      API + "/person/" + encodeURIComponent(markerA),
      tokenA
    );

    const foreignPerson = await request(
      "GET",
      API + "/person/" + encodeURIComponent(markerB),
      tokenA
    );

    check(
      ownPerson.status === 200 &&
      JSON.stringify(ownPerson.data).includes(
        String(txA._id)
      ) &&
      [200, 404].includes(foreignPerson.status) &&
      !JSON.stringify(foreignPerson.data).includes(
        String(txB._id)
      ) &&
      !JSON.stringify(foreignPerson.data).includes(markerB),
      "Cross-account person search blocked"
    );

    const attacks = [
      [
        "PUT",
        "/extend/" + txB._id,
        {
          new_due_date: "2027-01-15",
          extra_interest: 100,
          interest_paid: false
        },
        "Cross-account extension blocked"
      ],
      [
        "PUT",
        "/update/" + txB._id,
        {
          principal_amount: 1,
          start_date: "2026-12-01",
          due_date: "2026-12-15"
        },
        "Cross-account update blocked"
      ],
      [
        "PUT",
        "/paid/" + txB._id,
        { amount: 9999 },
        "Cross-account payment blocked"
      ],
      [
        "PUT",
        "/loan-emi/" + loanB._id,
        {
          emiCount: 1,
          penaltyAmount: 0,
          expectedCompletedEmi: 0,
          expectedRemainingEmi: 6,
          expectedEmiAmount: 1000
        },
        "Cross-account EMI payment blocked"
      ],
      [
        "PUT",
        "/close-loan/" + loanB._id,
        {
          settlementAmount: 5000,
          reason: "Isolation test",
          expectedCompletedEmi: 0,
          expectedRemainingEmi: 6,
          expectedEmiAmount: 1000,
          expectedVersion: loanB.__v
        },
        "Cross-account loan closure blocked"
      ],
      [
        "PUT",
        "/loan-history-date",
        {
          txId: String(loanB._id),
          emiIndex: 0,
          paid_date: "2026-12-10"
        },
        "Cross-account EMI history update blocked"
      ],
      [
        "DELETE",
        "/delete/" + txB._id,
        undefined,
        "Cross-account deletion blocked"
      ]
    ];

    for (const [method, path, body, label] of attacks) {
      result = await request(
        method,
        API + path,
        tokenA,
        body
      );

      check(
        result.status === 404,
        `${label} (HTTP ${result.status})`
      );
    }

    result = await request(
      "POST",
      API + "/add",
      tokenA,
      {
        user: String(idB),
        person_name: markerA + "-INJECTION",
        transaction_type: "normal",
        type: "incoming",
        principal_amount: 222,
        base_interest: 0,
        start_date: "2026-12-01",
        due_date: "2026-12-15"
      }
    );

    const created = await Transaction.findOne({
      person_name: markerA + "-INJECTION",
      user: { $in: [idA, idB] }
    }).lean();

    check(
      [200, 201].includes(result.status) &&
      created &&
      String(created.user) === String(idA),
      "Transaction ownership injection prevented"
    );

    const victimAfter = await Transaction.find({
      user: idB
    }).sort({ _id: 1 }).lean();

    assert.deepEqual(victimAfter, victimBefore);

    check(
      true,
      "Victim account financial records unchanged"
    );

  } finally {
    try {
      if (databaseVerified && fixturesStarted) {
        const transactions = await Transaction.deleteMany({
          user: { $in: [idA, idB] }
        });

        const users = await User.deleteMany({
          _id: { $in: [idA, idB] },
          email: { $in: [emailA, emailB] }
        });

        console.log(
          "Temporary transactions removed:",
          transactions.deletedCount
        );

        console.log(
          "Temporary users removed:",
          users.deletedCount
        );

        check(
          await Transaction.countDocuments({
            user: { $in: [idA, idB] }
          }) === 0 &&
          await User.countDocuments({
            _id: { $in: [idA, idB] }
          }) === 0,
          "Temporary test records safely cleaned up"
        );
      }
    } finally {
      await mongoose.disconnect();
    }
  }
}

main()
  .then(() => {
    console.log(`\nALL ${passed} CHECKS PASSED`);
  })
  .catch(error => {
    console.error("TEST FAILED:", error.name, error.message);
    process.exitCode = 1;
  });
