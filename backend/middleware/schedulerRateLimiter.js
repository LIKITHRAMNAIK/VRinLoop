const { rateLimit } = require("express-rate-limit");

const schedulerRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 30,

  standardHeaders: "draft-8",

  legacyHeaders: false,

  skipSuccessfulRequests: false,

  skipFailedRequests: false,

  passOnStoreError: false,

  handler: (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    return res.status(429).json({
      success: false,
      message: "Too many scheduler requests",
    });
  },
});

module.exports = schedulerRateLimiter;
