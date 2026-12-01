const assert = require("node:assert/strict");
const cron = require("node-cron");

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  let passed = 0;
  let executions = 0;
  let active = 0;
  let maxActive = 0;
  let receivedArguments = [];
  let completed = 0;

  const mockJob = async (
    testUserId = null,
    retryOnly = false
  ) => {
    receivedArguments.push({
      testUserId,
      retryOnly,
    });

    executions++;
    active++;
    maxActive = Math.max(maxActive, active);

    try {
      await sleep(2200);
    } finally {
      active--;
      completed++;
    }
  };

  const task = cron.schedule(
    "* * * * * *",
    () => mockJob(),
    {
      timezone: "Asia/Kolkata",
      noOverlap: true,
    }
  );

  try {
    await sleep(8500);

    assert.ok(executions >= 2);
    console.log("PASS 1: Automatic scheduler execution");
    passed++;

    assert.ok(receivedArguments.every(args =>
      args.testUserId === null &&
      args.retryOnly === false
    ));

    console.log("PASS 2: Correct callback arguments");
    passed++;

    assert.equal(maxActive, 1);
    console.log("PASS 3: Overlapping executions prevented");
    passed++;

    assert.ok(completed >= 1);
    console.log("PASS 4: Async execution completed");
    passed++;

    task.stop();

    const stoppedCount = executions;

    await sleep(2500);

    assert.equal(executions, stoppedCount);
    console.log("PASS 5: Scheduler stops correctly");
    passed++;

    console.log("Total executions:", executions);
    console.log("Maximum concurrent executions:", maxActive);
    console.log("ALL " + passed + " TESTS PASSED");

  } finally {
    task.destroy();
  }
}

main().catch(error => {
  console.error("TEST FAILED:", error.message);
  process.exitCode = 1;
});
