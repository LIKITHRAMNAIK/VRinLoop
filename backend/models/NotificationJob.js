
const mongoose = require("mongoose");

const JOB_TYPES = [
  "due_today",
  "due_tomorrow",
  "overdue",
  "weekly_upcoming",
  "monthly_statement",
];

const notificationJobSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },

    type: {
      type: String,
      enum: JOB_TYPES,
      required: true,
      immutable: true,
    },

    periodKey: {
      type: String,
      required: true,
      immutable: true,
    },

    status: {
      type: String,
      enum: ["running", "completed", "failed"],
      required: true,
    },

    source: {
      type: String,
      enum: ["internal_cron", "external_scheduler", "startup"],
      required: true,
    },

    attempts: {
      type: Number,
      default: 1,
      min: 1,
    },

    lockToken: {
      type: String,
      default: null,
    },

    leaseUntil: {
      type: Date,
      default: null,
    },

    startedAt: {
      type: Date,
      required: true,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    lastError: {
      type: String,
      default: null,
      maxlength: 250,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
    collection: "notificationjobs",
  }
);

module.exports = mongoose.model(
  "NotificationJob",
  notificationJobSchema
);
