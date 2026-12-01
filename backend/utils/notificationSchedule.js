
const IST_OFFSET_MS = 330 * 60 * 1000;

function getISTScheduleParts(now = new Date()) {
  if (
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("Invalid notification schedule date");
  }

  const ist = new Date(
    now.getTime() + IST_OFFSET_MS
  );

  return {
    dayOfWeek: ist.getUTCDay(),
    dayOfMonth: ist.getUTCDate(),
    minutes:
      ist.getUTCHours() * 60 +
      ist.getUTCMinutes(),
  };
}

function getEligibleJobs(now = new Date()) {
  const {
    dayOfWeek,
    dayOfMonth,
    minutes,
  } = getISTScheduleParts(now);

  const jobs = [];

  // Daily reminders
  if (minutes >= 8 * 60) {
    jobs.push("due_today");
  }

  if (minutes >= 8 * 60 + 5) {
    jobs.push("due_tomorrow");
  }

  if (minutes >= 9 * 60) {
    jobs.push("overdue");
  }

  // Weekly recovery: Monday 8 AM through Sunday
  if (
    dayOfWeek !== 1 ||
    minutes >= 8 * 60
  ) {
    jobs.push("weekly_upcoming");
  }

  // Monthly recovery: 3rd at 9 AM through month end
  if (
    dayOfMonth > 3 ||
    (
      dayOfMonth === 3 &&
      minutes >= 9 * 60
    )
  ) {
    jobs.push("monthly_statement");
  }

  return jobs;
}

function isJobEligible(type, now = new Date()) {
  return getEligibleJobs(now).includes(type);
}

module.exports = {
  getISTScheduleParts,
  getEligibleJobs,
  isJobEligible,
};
