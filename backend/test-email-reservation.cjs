const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const path = require("path");
const crypto = require("crypto");

async function main() {
  process.env.NODE_ENV = "test";

  const result = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  if (result.error || !result.parsed?.MONGO_URI) {
    throw new Error("Test configuration missing");
  }

  const uri = new URL(process.env.MONGO_URI);

  assert.equal(uri.protocol, "mongodb+srv:");
  assert.equal(uri.username, "vrinloop_test_user");
  assert.equal(uri.pathname, "/vrinloop_test");

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
  });

  assert.equal(mongoose.connection.name, "vrinloop_test");

  const EmailLog = require("./models/EmailLog");

  const {
    reserveEmail,
    markEmailSent,
    markEmailUncertain,
  } = require("./utils/emailReservation");

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(index =>
    index.name === "unique_user_email_type_date" &&
    index.unique === true &&
    JSON.stringify(index.key) ===
      JSON.stringify({ user: 1, type: 1, date: 1 })
  ));

  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  const type = "reservation_test_" + crypto.randomUUID();
  const date = "2026-12-01";

  try {
    const reservations = await Promise.all(
      Array.from({ length: 10 }, () =>
        reserveEmail(userA, type, date)
      )
    );

    const successful = reservations.filter(Boolean);

    assert.equal(successful.length, 1);
    console.log("PASS: Only one simultaneous reservation");

    assert.equal(reservations.filter(x => !x).length, 9);
    console.log("PASS: Nine duplicate reservations blocked");

    const reservationB = await reserveEmail(
      userB, type, date
    );

    assert.ok(reservationB);
    console.log("PASS: Separate user reservation allowed");

    await assert.rejects(() =>
      markEmailSent({
        _id: successful[0]._id,
        user: userB,
        type,
        date,
      })
    );

    console.log("PASS: Cross-user status update blocked");

    await markEmailSent(successful[0]);

    const sent = await EmailLog.findById(
      successful[0]._id
    );

    assert.equal(sent.status, "sent");
    assert.ok(sent.sentAt);

    console.log("PASS: Sent status recorded");

    await markEmailUncertain(reservationB);

    const uncertain = await EmailLog.findById(
      reservationB._id
    );

    assert.equal(uncertain.status, "uncertain");

    console.log("PASS: Uncertain status recorded");

    assert.equal(
      await reserveEmail(userA, type, date),
      null
    );

    assert.equal(
      await reserveEmail(userB, type, date),
      null
    );

    console.log("PASS: Duplicate resend blocked");
    console.log("ALL 7 TESTS PASSED");

  } finally {
    const cleanup = await EmailLog.deleteMany({
      user: { $in: [userA, userB] },
      type,
      date,
    });

    console.log("Temporary test logs removed:",
      cleanup.deletedCount);
  }
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error.name);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
