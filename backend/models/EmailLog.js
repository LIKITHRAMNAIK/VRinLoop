const mongoose = require("mongoose");

const emailLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    type: {
      type: String,
      required: true,
    },

    date: {
      type: String,
      required: true,
    },

    status: {
      type: String,
      default: "sent",
    },

    attempts: {
      type: Number,
      default: 0,
    },

    claimedAt: {
      type: Date,
      default: null,
    },

    sentAt: {
      type: Date,
      default: null,
    },

    nextRetryAt: {
      type: Date,
      default: null,
    },

    lastError: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  },
);

emailLogSchema.index(
  {
    user: 1,
    type: 1,
    date: 1,
  },
  {
    unique: true,
    name: "unique_user_email_type_date",
  },
);

module.exports = mongoose.model(
  "EmailLog",
  emailLogSchema,
);