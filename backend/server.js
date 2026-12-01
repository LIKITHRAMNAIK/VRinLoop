const path = require("path");

const isTestMode = process.env.NODE_ENV === "test";

const envResult = require("dotenv").config({
  path: path.join(__dirname, isTestMode ? ".env.test" : ".env"),
  override: isTestMode,
});

if (isTestMode && envResult.error) {
  console.error("Test environment file could not be loaded.");
  process.exit(1);
}

// Prevent accidental use of production credentials during testing
if (isTestMode) {
  const testEnv = envResult.parsed || {};

  const requiredVariables = [
    "MONGO_URI",
    "JWT_SECRET",
    "BREVO_API_KEY",
    "BREVO_SENDER_EMAIL",
  ];

  for (const variable of requiredVariables) {
    if (!testEnv[variable]?.trim()) {
      console.error(`Missing test environment variable: ${variable}`);
      process.exit(1);
    }
  }

  try {
    const testUri = new URL(process.env.MONGO_URI);

    if (
      testUri.protocol !== "mongodb+srv:" ||
      testUri.username !== "vrinloop_test_user" ||
      testUri.pathname !== "/vrinloop_test"
    ) {
      throw new Error("Incorrect test database configuration");
    }
  } catch {
    console.error("Unsafe test database configuration. Startup blocked.");
    process.exit(1);
  }

  console.log("Test environment configuration verified.");
}

const express = require("express");
const createSchedulerRouter = require("./routes/schedulerRoutes");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const transactionRoutes = require("./routes/transactionRoutes");

const authRoutes = require("./routes/authRoutes");

const cron = require("node-cron");

const app = express();
const cors = require("cors");
const feedbackRoutes = require("./routes/feedbackRoutes");
const imageRoutes = require("./routes/imageRoutes");
const { executeNotificationJob } = require("./services/notificationCoordinator");
const { recoverMissedNotifications } = require("./services/notificationRecovery");





const { runEmailRetryCron } = require("./cron/emailRetryCron");
// Trust the nearest reverse proxy in production
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}


// Allowed frontend origins
const allowedOrigins = [
  "https://vr-in-loop.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

// Secure CORS configuration
app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests without a browser origin
      if (!origin) {
        return callback(null, true);
      }

      // Allow approved frontend origins
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      // Do not grant CORS access to other origins
      return callback(null, false);
    },

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
    ],
  }),
);

// Scheduler requests must be authenticated and parsed
// before reaching the global application JSON parser.
app.use(
  "/api/scheduler",
  createSchedulerRouter({
    verifyEmailReservationIndex: async () =>
      verifyEmailReservationIndex(),
  })
);

// Prevent unknown scheduler paths from reaching
// the global application body parser.
app.use("/api/scheduler", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  return res.status(404).json({
    success: false,
    message: "Not found",
  });
});

// Existing application parser remains unchanged.
app.use(express.json());

// Public image access is disabled.
// Uploaded images must be accessed through
// the authenticated /api/images endpoint.
app.use("/uploads", (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  return res.status(404).json({
    success: false,
    message: "Image not found",
  });
});

app.use("/api/feedback", feedbackRoutes);
app.use("/api/images", imageRoutes);


// ✅ ONLY THIS ROUTE
app.use("/api/transactions", transactionRoutes);
app.use("/api/auth", authRoutes);

app.get("/", (req, res) => {
  res.send("Money Tracker API running");
});



const PORT = process.env.PORT || 5000;
// Verify the required email reservation index
const verifyEmailReservationIndex = async () => {
  try {
    const indexes = await mongoose.connection.db
      .collection("emaillogs")
      .indexes();

    const requiredIndex = indexes.find(
      (index) => index.name === "unique_user_email_type_date"
    );

    const expectedKeys = [
      ["user", 1],
      ["type", 1],
      ["date", 1],
    ];

    const valid =
      requiredIndex &&
      requiredIndex.unique === true &&
      JSON.stringify(Object.entries(requiredIndex.key)) ===
        JSON.stringify(expectedKeys) &&
      !requiredIndex.sparse &&
      !requiredIndex.partialFilterExpression &&
      requiredIndex.expireAfterSeconds === undefined &&
      (!requiredIndex.collation ||
        requiredIndex.collation.locale === "simple");

    if (!valid) {
      console.error(
        "Required email reservation index is missing or invalid."
      );
      return false;
    }

    console.log("Email reservation unique index verified.");
    return true;
  } catch (error) {
    console.error(
      "Email reservation index verification failed:",
      error.name
    );
    return false;
  }
};

// Execute internal notifications through the shared coordinator.
async function runScheduledNotification(type) {
  if (
    isTestMode ||
    process.env.ENABLE_CRON === "false"
  ) {
    return;
  }

  try {
    const indexVerified =
      await verifyEmailReservationIndex();

    if (indexVerified !== true) {
      console.error(
        "[internal_cron] Blocked by database safety gate:",
        type
      );

      return;
    }

    const result = await executeNotificationJob(
      type,
      "internal_cron"
    );

    if (result?.success !== true) {
      console.error(
        "[internal_cron] Execution incomplete:",
        type
      );
    }

    return result;

  } catch {
    console.error(
      "[internal_cron] Execution failed:",
      type
    );
  }
}

// Run notification recovery without blocking API availability.
async function runNotificationRecovery(source) {
  if (
    isTestMode ||
    process.env.ENABLE_CRON === "false" ||
    process.env.ENABLE_NOTIFICATION_RECOVERY !== "true"
  ) {
    return;
  }

  try {
    const result = await recoverMissedNotifications({
      source,
      verifyEmailReservationIndex,
    });

    if (
      result?.status === "disabled" ||
      result?.status === "already_running"
    ) {
      return result;
    }

    if (result?.success !== true) {
      console.error(
        "[notification_recovery] Execution incomplete:",
        source
      );
    }

    return result;

  } catch {
    console.error(
      "[notification_recovery] Execution failed:",
      source
    );
  }
}

// Start server only after database connection
const startServer = async () => {
  try {
    // Wait for MongoDB connection
    await connectDB();

// Verify actual database connection in test mode
if (isTestMode) {
  if (mongoose.connection.name !== "vrinloop_test") {
    await mongoose.disconnect();
    throw new Error("Unsafe database connection. Startup blocked.");
  }

  console.log("Connected to isolated database: vrinloop_test");
}

    // Verify notification safety before scheduling cron jobs
const cronEnabled =
  !isTestMode && process.env.ENABLE_CRON !== "false";

const emailIndexVerified =
  cronEnabled && (await verifyEmailReservationIndex());

if (cronEnabled && !emailIndexVerified) {
  console.error(
    "Notification scheduling blocked for safety. API remains available."
  );
}

// Schedule notification cron jobs only when protected
if (cronEnabled && emailIndexVerified) {
  const cronOptions = {
  timezone: "Asia/Kolkata",
  noOverlap: true,
};

cron.schedule(
  "0 8 * * *",
  () => runScheduledNotification("due_today"),
  cronOptions
);

cron.schedule(
  "5 8 * * *",
  () => runScheduledNotification("due_tomorrow"),
  cronOptions
);

cron.schedule(
  "0 9 * * *",
  () => runScheduledNotification("overdue"),
  cronOptions
);

cron.schedule(
  "0 8 * * 1",
  () => runScheduledNotification("weekly_upcoming"),
  cronOptions
);

cron.schedule(
  "0 9 3 * *",
  () => runScheduledNotification("monthly_statement"),
  cronOptions
);
cron.schedule(
  "*/5 * * * *",
  async () => {
    try {
      if (!(await verifyEmailReservationIndex())) {
        console.error("[email_retry] Blocked by database safety gate");
        return;
      }

      await runEmailRetryCron();
    } catch (error) {
      console.error("[email_retry] Scheduler failed:", error.name);
    }
  },
  cronOptions
);

// Periodically recover eligible missed notification jobs.
if (process.env.ENABLE_NOTIFICATION_RECOVERY === "true") {
  cron.schedule(
    "*/15 * * * *",
    () => runNotificationRecovery("internal_cron"),
    cronOptions
  );

  console.log(
    "Missed Notification Recovery Scheduled (Every 15 Minutes)"
  );
}

console.log("Notification timezone: Asia/Kolkata (IST)");

  console.log("Due Today Cron Scheduled");
  console.log("Due Tomorrow Cron Scheduled");
  console.log("Overdue Cron Scheduled");
  console.log("Weekly Upcoming Cron Scheduled");
  console.log("Monthly Statement Cron Scheduled");
  console.log("Email Retry Cron Scheduled (Every 5 Minutes)");
} else {
  console.log("Scheduled notification cron jobs disabled.");
}

    // Start accepting API requests
if (isTestMode) {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Test server running at http://127.0.0.1:${PORT}`);
  });
} else {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);

    // Recover eligible missed jobs only after the API is listening.
    if (
      cronEnabled &&
      emailIndexVerified === true &&
      process.env.ENABLE_NOTIFICATION_RECOVERY === "true"
    ) {
      void runNotificationRecovery("startup");
    }
  });
}
  } catch (error) {
    console.error("Server Startup Error:", error.message);
    process.exit(1);
  }
};

startServer();
