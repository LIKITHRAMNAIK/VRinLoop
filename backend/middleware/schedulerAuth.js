const { timingSafeEqual } = require("crypto");

const SECRET_PATTERN = /^[a-f0-9]{64}$/;

function schedulerAuth(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (
    process.env.NODE_ENV === "test" ||
    process.env.ENABLE_CRON === "false" ||
    process.env.ENABLE_EXTERNAL_SCHEDULER !== "true"
  ) {
    return res.status(503).json({
      success: false,
      message: "Scheduler unavailable",
    });
  }

  const expectedSecret = process.env.SCHEDULER_SECRET;

  if (
    typeof expectedSecret !== "string" ||
    expectedSecret.length !== 64 ||
    !SECRET_PATTERN.test(expectedSecret)
  ) {
    console.error(
      "[scheduler_auth] Invalid scheduler configuration"
    );

    return res.status(503).json({
      success: false,
      message: "Scheduler unavailable",
    });
  }

  const reject = () =>
    res.status(401).json({
      success: false,
      message: "Unauthorized",
    });

  const rawHeaders = req.rawHeaders || [];
  let authorizationCount = 0;

  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (
      rawHeaders[i].toLowerCase() === "authorization"
    ) {
      authorizationCount++;
    }
  }

  if (authorizationCount !== 1) {
    return reject();
  }

  const authorization = req.headers.authorization;

  if (
    typeof authorization !== "string" ||
    authorization.length !== 71
  ) {
    return reject();
  }

  const match = /^Bearer ([a-f0-9]{64})$/.exec(
    authorization
  );

  if (!match) {
    return reject();
  }

  const providedSecret = match[1];

  try {
    const expectedBuffer = Buffer.from(
      expectedSecret,
      "hex"
    );

    const providedBuffer = Buffer.from(
      providedSecret,
      "hex"
    );

    if (
      expectedBuffer.length !== 32 ||
      providedBuffer.length !== 32 ||
      !timingSafeEqual(
        expectedBuffer,
        providedBuffer
      )
    ) {
      return reject();
    }

  } catch {
    return reject();
  }

  return next();
}

module.exports = schedulerAuth;
