const IST_OFFSET = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function getISTDateKey(now = new Date()) {
  return new Date(now.getTime() + IST_OFFSET)
    .toISOString()
    .slice(0, 10);
}

function getDueDateRange(offset = 0, days = 1, now = new Date()) {
  const dateKey = getISTDateKey(now);
  const base = Date.parse(`${dateKey}T00:00:00.000Z`);

  const start = new Date(base + offset * DAY_MS);
  const end = new Date(base + (offset + days) * DAY_MS);

  return { start, end };
}

function getISTWeekKey(now = new Date()) {
  const date = new Date(
    `${getISTDateKey(now)}T00:00:00.000Z`
  );

  const daysSinceMonday = (date.getUTCDay() + 6) % 7;

  date.setUTCDate(
    date.getUTCDate() - daysSinceMonday
  );

  return date.toISOString().slice(0, 10);
}

function getISTMonthKey(now = new Date()) {
  return getISTDateKey(now).slice(0, 7);
}

function getISTWeekRange(now = new Date()) {
  const weekKey = getISTWeekKey(now);

  const start = new Date(
    `${weekKey}T00:00:00.000Z`
  );

  const end = new Date(
    start.getTime() + 7 * DAY_MS
  );

  return { start, end };
}

module.exports = {
  getISTDateKey,
  getDueDateRange,
  getISTWeekKey,
  getISTMonthKey,
  getISTWeekRange,
};

function getISTOverdueDays(dueDate, now = new Date()) {
  const due = new Date(dueDate);

  if (dueDate == null || !Number.isFinite(due.getTime())) {
    throw new Error("Invalid due date");
  }

  const dueKey = due.toISOString().slice(0, 10);
  const todayKey = getISTDateKey(now);

  const dueDay = Date.parse(`${dueKey}T00:00:00.000Z`);
  const today = Date.parse(`${todayKey}T00:00:00.000Z`);

  return Math.max(
    0,
    Math.floor((today - dueDay) / DAY_MS)
  );
}

module.exports.getISTOverdueDays = getISTOverdueDays;