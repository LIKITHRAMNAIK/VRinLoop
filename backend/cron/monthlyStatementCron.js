
const {
  getISTMonthKey,
} = require("../utils/notificationDates");

const fs = require("fs/promises");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const {
  generateMonthlyStatement,
} = require("../services/pdfService");

const sendMail = require("../utils/sendMail");

const {
  reserveOrRetryEmail,
  canAttemptEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
  markEmailInterrupted,
} = require("../utils/emailReservation");

const runMonthlyStatementCron = async (
  testUserId = null,
  retryOnly = false,
  options = {}
) => {
  const runDate = options.runDate ?? new Date();

  const result = {
    type: "monthly_statement",
    success: false,
    interrupted: false,
    usersFound: 0,
    eligibleUsers: 0,
    sent: 0,
    skipped: 0,
    retryable: 0,
    failed: 0,
    uncertain: 0,
    processingErrors: 0,
    cleanupErrors: 0,
  };

  const assertExecution = async () => {
    try {
      if (
        result.interrupted ||
        getISTMonthKey(new Date()) !==
          getISTMonthKey(runDate)
      ) {
        throw new Error(
          "Notification month expired"
        );
      }

      if (
        options.assertExecution &&
        !(await options.assertExecution())
      ) {
        throw new Error(
          "Notification execution lock lost"
        );
      }

      // Recheck after asynchronous lock verification.
      if (
        getISTMonthKey(new Date()) !==
        getISTMonthKey(runDate)
      ) {
        throw new Error(
          "Notification month expired"
        );
      }

    } catch (error) {
      result.interrupted = true;
      throw error;
    }
  };

  try {
    if (
      !(runDate instanceof Date) ||
      !Number.isFinite(runDate.getTime())
    ) {
      throw new Error(
        "Invalid notification execution date"
      );
    }

    console.log(
      "Running Monthly Statement Cron..."
    );

    const filter = {
      "notifications.monthlyStatement": true,
    };

    if (process.env.NODE_ENV === "test") {
      if (!testUserId) {
        throw new Error(
          "Test user ID is required"
        );
      }

      filter._id = testUserId;
    }

    await assertExecution();

    const users = await User.find(filter);

    result.usersFound = users.length;

    const monthKey = getISTMonthKey(runDate);

    const nextMonth = new Date(
      monthKey + "-01T00:00:00.000Z"
    );

    nextMonth.setUTCMonth(
      nextMonth.getUTCMonth() + 1
    );

    const legacyRange = {
      start: monthKey + "-01",
      end: nextMonth.toISOString().slice(0, 10),
    };

    for (const user of users) {
      await assertExecution();

      let pdfPath = null;
      let reservation = null;
      let accepted = false;
      let deliveryStarted = false;

      try {
        const eligible = await canAttemptEmail(
          user._id,
          "monthly_statement",
          monthKey,
          legacyRange,
          retryOnly
        );

        if (!eligible) {
          result.skipped++;

          console.log(
            "[monthly_statement] Not eligible"
          );

          continue;
        }

        result.eligibleUsers++;

        await assertExecution();

        // Preserve the complete financial portfolio.
        const transactions = await Transaction.find({
          user: user._id,
        });

        await assertExecution();

        pdfPath = await generateMonthlyStatement(
          user,
          transactions
        );

        console.log(
          "[monthly_statement] Temporary PDF generated"
        );

        // PDF generation may take time.
        // Verify ownership of the execution lock again.
        await assertExecution();

        reservation = await reserveOrRetryEmail(
          user._id,
          "monthly_statement",
          monthKey,
          legacyRange,
          retryOnly
        );

        if (!reservation) {
          result.skipped++;

          console.log(
            "[monthly_statement] Duplicate reservation skipped"
          );

          continue;
        }

        await assertExecution();

        const safeName = String(
          user.name ?? ""
        ).replace(
          /[&<>"']/g,
          ch => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[ch]
        );

        deliveryStarted = true;

        const emailSent = await sendMail(
          user.email,
          "VRinLoop - Monthly Financial Statement",
          `
          <p>Hello ${safeName},</p>

          <p>
            Your monthly VRinLoop
            financial statement
            is attached.
          </p>

          <p>
            Please find the PDF
            report attached for
            your records.
          </p>

          <br/>

          <p>
            Regards,<br/>
            VRinLoop Team
          </p>
          `,
          pdfPath
        );

        if (emailSent !== true) {
          throw new Error(
            "Monthly Statement email request failed"
          );
        }

        accepted = true;

        await markEmailSent(reservation);

        result.sent++;

        console.log(
          process.env.NODE_ENV === "test" &&
          process.env.ENABLE_TEST_EMAIL !== "true"
            ? "[monthly_statement] Simulated email completed"
            : "[monthly_statement] Email accepted by Brevo"
        );

      } catch (error) {
        if (!reservation) {
          result.processingErrors++;

          console.error(
            "[monthly_statement] Preparation or reservation failed"
          );

        } else {
          try {
            if (accepted) {
              await markEmailUncertain(
                reservation
              );

              result.uncertain++;

            } else if (!deliveryStarted) {
              const status =
                await markEmailInterrupted(
                  reservation
                );

              result[status]++;

              console.log(
                "[monthly_statement] Execution interrupted before delivery"
              );

            } else {
              const status = await markEmailFailure(
                reservation,
                error
              );

              result[status]++;
            }

          } catch {
            result.processingErrors++;

            console.error(
              "[monthly_statement] Reservation status update failed"
            );
          }
        }

      } finally {
        if (pdfPath) {
          try {
            await fs.unlink(pdfPath);

            console.log(
              "[monthly_statement] Temporary PDF deleted"
            );

          } catch (error) {
            if (error.code !== "ENOENT") {
              result.cleanupErrors++;

              console.error(
                "[monthly_statement] Temporary PDF cleanup failed"
              );
            }
          }
        }
      }

      if (result.interrupted) break;
    }

    await assertExecution();

    result.success =
      !result.interrupted &&
      result.processingErrors === 0 &&
      result.cleanupErrors === 0;

  } catch {
    if (!result.interrupted) {
      result.processingErrors++;
    }

    console.error(
      "[monthly_statement] Job execution incomplete"
    );
  }

  console.log(
    "[monthly_statement] Execution summary:",
    result
  );

  return result;
};

module.exports = {
  runMonthlyStatementCron,
};
