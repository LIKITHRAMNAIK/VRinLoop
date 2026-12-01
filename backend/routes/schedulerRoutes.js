const express = require("express");

const schedulerAuth = require(
  "../middleware/schedulerAuth"
);

const schedulerRateLimiter = require(
  "../middleware/schedulerRateLimiter"
);

const {
  executeNotificationJob,
} = require("../services/notificationCoordinator");

const ALLOWED_JOB_TYPES = new Set([
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
]);

function createSchedulerRouter({
  verifyEmailReservationIndex,
} = {}) {
  if (typeof verifyEmailReservationIndex !== "function") {
    throw new Error("Scheduler database safety gate required");
  }

  const router = express.Router();

  router.post(
    "/run",

    schedulerRateLimiter,

    schedulerAuth,

    // Require JSON before attempting body parsing.
    (req, res, next) => {
      if (!req.is("application/json")) {
        return res.status(415).json({
          success: false,
          message: "JSON request required",
        });
      }

      return next();
    },

    // Parse only authenticated scheduler requests.
    express.json({
      limit: 1024,
      strict: true,
      inflate: false,
    }),

    // Return safe parsing errors without exposing input.
    (error, req, res, next) => {
      if (res.headersSent) {
        return next(error);
      }

      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");

      if (error.type === "entity.too.large") {
        return res.status(413).json({
          success: false,
          message: "Scheduler request too large",
        });
      }

      if (
        error.type === "encoding.unsupported" ||
        error.type === "charset.unsupported"
      ) {
        return res.status(415).json({
          success: false,
          message: "Unsupported request encoding",
        });
      }

      return res.status(400).json({
        success: false,
        message: "Invalid scheduler request",
      });
    },

    async (req, res) => {
      // Reject query parameters.
      if (Object.keys(req.query).length !== 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid scheduler request",
        });
      }

      // Require a JSON request.
      if (!req.is("application/json")) {
        return res.status(415).json({
          success: false,
          message: "JSON request required",
        });
      }

      const body = req.body;

      // Only the notification type may be supplied.
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !Object.prototype.hasOwnProperty.call(
          body,
          "type"
        ) ||
        typeof body.type !== "string" ||
        !ALLOWED_JOB_TYPES.has(body.type)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid scheduler request",
        });
      }

      const type = body.type;

      try {
        // Fail closed if duplicate-email protection
        // is missing or cannot be verified.
        const indexVerified =
          await verifyEmailReservationIndex();

        if (indexVerified !== true) {
          return res.status(503).json({
            success: false,
            message: "Scheduler unavailable",
          });
        }

        const result = await executeNotificationJob(
          type,
          "external_scheduler"
        );

        if (
          !result ||
          result.type !== type
        ) {
          throw new Error("Invalid coordinator result");
        }

        // Return only explicitly approved fields.
        // Never return account or transaction data.
        if (
          result.success === true &&
          result.status === "completed"
        ) {
          return res.status(200).json({
            success: true,
            type,
            status: "completed",
          });
        }

        if (
          result.success === true &&
          result.status === "not_due"
        ) {
          return res.status(200).json({
            success: true,
            type,
            status: "not_due",
          });
        }

        if (
          result.success === true &&
          result.status === "not_acquired"
        ) {
          return res.status(409).json({
            success: false,
            type,
            status: "not_acquired",
          });
        }

        return res.status(503).json({
          success: false,
          type,
          message: "Scheduler execution incomplete",
        });

      } catch {
        console.error(
          "[scheduler_route] Execution failed"
        );

        return res.status(503).json({
          success: false,
          message: "Scheduler unavailable",
        });
      }
    }
  );

  // Reject unsupported HTTP methods.
  router.all("/run", (req, res) => {
    res.setHeader("Allow", "POST");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    return res.status(405).json({
      success: false,
      message: "Method not allowed",
    });
  });

  return router;
}

module.exports = createSchedulerRouter;
