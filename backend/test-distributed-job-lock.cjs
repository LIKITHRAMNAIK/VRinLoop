const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const path = require("node:path");
const { fork } = require("node:child_process");

let passed = 0;

function pass(name) {
  console.log(`PASS ${++passed}: ${name}`);
}

async function connectSafe() {
  const config = require("dotenv").config({
    path: path.join(__dirname, ".env.test"),
    override: true,
    quiet: true,
  });

  assert.ok(!config.error && config.parsed?.MONGO_URI);

  process.env.NODE_ENV = "test";
  process.env.ENABLE_CRON = "false";
  process.env.ENABLE_TEST_EMAIL = "false";
  process.env.ENABLE_EXTERNAL_SCHEDULER = "false";
  process.env.ENABLE_NOTIFICATION_RECOVERY = "false";

  global.fetch = async () => {
    throw new Error("External HTTP blocked");
  };

  const uri = new URL(process.env.MONGO_URI);

  assert.equal(uri.protocol, "mongodb+srv:");
  assert.equal(uri.username, "vrinloop_test_user");
  assert.equal(uri.pathname, "/vrinloop_test");

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 15000,
  });

  assert.equal(
    mongoose.connection.name,
    "vrinloop_test"
  );
}

async function worker() {
  await connectSafe();

  const L = require("./utils/notificationJobLock");

  process.once("message", async message => {
    try {
      assert.equal(message.action, "acquire");

      const job = await L.acquireJob(
        message.type,
        message.source,
        new Date(message.runDate)
      );

      if (job) {
        assert.equal(await L.ownsJobLock(job), true);
      }

      process.send({
        kind: "result",
        acquired: Boolean(job),
        pid: process.pid,
        attempts: job?.attempts ?? null,
      });

    } catch {
      process.exitCode = 1;

      process.send({
        kind: "error",
      });

    } finally {
      await mongoose.disconnect();

      if (process.connected) {
        process.disconnect();
      }
    }
  });

  process.send({
    kind: "ready",
    pid: process.pid,
  });
}

async function parent() {
  await connectSafe();

  const Job = require("./models/NotificationJob");
  const L = require("./utils/notificationJobLock");

  pass("Parent connected to isolated test database");

  assert.equal(
    await Job.countDocuments({}),
    0,
    "Test job collection must be empty"
  );

  pass("Empty notification test collection verified");

  const type = "due_today";
  const runDate = new Date();
  const identity = L.getJobIdentity(type, runDate);

  const children = [];
  const results = [];
  const ready = new Set();
  const exited = new Set();

  const sources = [
    "internal_cron",
    "external_scheduler",
    "startup",
  ];

  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Distributed test timed out"));
      }, 90000);

      function finish(error) {
        clearTimeout(timeout);

        if (error) reject(error);
        else resolve();
      }

      for (let i = 0; i < 6; i++) {
        const child = fork(
          __filename,
          ["--worker"],
          {
            stdio: [
              "ignore",
              "inherit",
              "inherit",
              "ipc",
            ],
          }
        );

        children.push(child);

        child.on("error", finish);

        child.on("message", message => {
          if (message.kind === "error") {
            finish(new Error("Worker failed"));
            return;
          }

          if (message.kind === "ready") {
            ready.add(message.pid);

            if (ready.size === 6) {
              children.forEach((worker, index) => {
                worker.send({
                  action: "acquire",
                  type,
                  source: sources[index % 3],
                  runDate: runDate.toISOString(),
                });
              });
            }
          }

          if (message.kind === "result") {
            results.push(message);
          }
        });

        child.on("exit", code => {
          exited.add(child.pid);

          if (code !== 0) {
            finish(new Error("Worker exited unsuccessfully"));
            return;
          }

          if (exited.size === 6) {
            finish();
          }
        });
      }
    });

    assert.equal(ready.size, 6);
    pass("Six independent workers initialized");

    assert.equal(results.length, 6);

    assert.equal(
      new Set(results.map(r => r.pid)).size,
      6
    );

    pass("Six distinct Node.js processes verified");

    const winners = results.filter(r => r.acquired);

    assert.equal(winners.length, 1);
    pass("Exactly one process acquired the job");

    assert.equal(
      results.filter(r => !r.acquired).length,
      5
    );

    pass("Five competing processes blocked");

    assert.equal(winners[0].attempts, 1);
    pass("Concurrent requests did not increase attempts");

    const job = await Job.findById(identity.id);

    assert.ok(job);
    assert.equal(job.status, "running");
    assert.equal(job.attempts, 1);
    assert.ok(job.lockToken);

    pass("Actual MongoDB lock state verified");

    assert.equal(await Job.countDocuments({}), 1);
    pass("Only one job record created");

    assert.equal(
      await L.acquireJob(type, "startup", runDate),
      null
    );

    pass("Additional execution blocked by active lock");

    assert.equal(await L.completeJob(job), true);
    pass("Winning job lock finalized successfully");

    assert.equal(
      await L.acquireJob(
        type,
        "external_scheduler",
        runDate
      ),
      null
    );

    pass("Completed job cannot be acquired again");

  } finally {
    await Promise.all(children.map(child => {
      if (
        child.exitCode !== null ||
        child.signalCode !== null
      ) {
        return Promise.resolve();
      }

      return new Promise(resolve => {
        child.once("exit", resolve);
        child.kill();
      });
    }));

    const cleanup = await Job.deleteOne({
      _id: identity.id,
    });

    console.log(
      "Temporary job records removed:",
      cleanup.deletedCount
    );

    assert.equal(await Job.countDocuments({}), 0);
    pass("Temporary distributed test fixture cleaned up");
  }

  console.log(`ALL ${passed} TESTS PASSED`);
}

const isWorker = process.argv.includes("--worker");

(isWorker ? worker() : parent())
  .catch(async error => {
    console.error("TEST FAILED:", error.name);

    process.exitCode = 1;

    if (isWorker && process.connected) {
      process.send({ kind: "error" });
      process.disconnect();
    }

    await mongoose.disconnect();
  })
  .finally(async () => {
    if (!isWorker) {
      await mongoose.disconnect();
    }
  });
