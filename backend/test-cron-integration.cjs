const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const path = require("path");

async function main() {
  process.env.NODE_ENV = "test";

  const result = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
  });

  if (result.error || !result.parsed?.MONGO_URI) {
    throw new Error("Test configuration missing");
  }

  process.env.NODE_ENV = "test";
  process.env.ENABLE_TEST_EMAIL = "false";
  delete process.env.TEST_EMAIL_RECIPIENT;

  const uri = new URL(process.env.MONGO_URI);

  assert.equal(uri.protocol, "mongodb+srv:");
  assert.equal(uri.username, "vrinloop_test_user");
  assert.equal(uri.pathname, "/vrinloop_test");

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
  });

  assert.equal(mongoose.connection.name, "vrinloop_test");

  const userId = process.env.CRON_TEST_USER_ID;

  assert.ok(mongoose.isValidObjectId(userId));

  const User = require("./models/User");
  const EmailLog = require("./models/EmailLog");

  assert.ok(await User.exists({ _id: userId }));

  const indexes = await EmailLog.collection.indexes();

  assert.ok(indexes.some(index =>
    index.name === "unique_user_email_type_date" &&
    index.unique === true
  ));

  console.log("Database:", mongoose.connection.name);
  console.log("Real email delivery:", false);

  const jobs = [
    ["Due Today", require("./cron/dueTodayCron").runDueTodayCron],
    ["Due Tomorrow", require("./cron/dueTomorrowCron").runDueTomorrowCron],
    ["Overdue", require("./cron/overdueCron").runOverdueCron],
    ["Weekly Upcoming", require("./cron/weeklyUpcomingCron").runWeeklyUpcomingCron],
    ["Monthly Statement", require("./cron/monthlyStatementCron").runMonthlyStatementCron],
  ];

  for (const [name, run] of jobs) {
    console.log("\n========== " + name + " ==========");
    await run(userId);
    console.log("Execution returned:", name);
  }

  console.log("\n========== EMAIL LOGS ==========");

  const logs = await EmailLog.find({
    user: userId,
  }).select("type date status attempts -_id").lean();

  console.table(logs);

  console.log("Cron execution review completed.");
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error.name);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
