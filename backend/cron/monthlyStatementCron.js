const { getISTMonthKey } = require("../utils/notificationDates");

const fs = require("fs/promises");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const { generateMonthlyStatement } = require("../services/pdfService");
const sendMail = require("../utils/sendMail");


const {
  reserveOrRetryEmail,
  canAttemptEmail,
  markEmailFailure,
  markEmailSent,
  markEmailUncertain,
} = require("../utils/emailReservation");

const runMonthlyStatementCron = async (testUserId = null, retryOnly = false) => {
  const runDate = new Date();
  try {
    console.log("Running Monthly Statement Cron...");

    const filter = {
      "notifications.monthlyStatement": true,
    };

    if (process.env.NODE_ENV === "test") {
      if (!testUserId) {
        throw new Error("Test user ID is required");
      }

      filter._id = testUserId;
    }

    const users = await User.find(filter);

    for (const user of users) {
      let pdfPath = null;
      let reservation = null;
      let accepted = false;

      try {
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



        const eligible = await canAttemptEmail(
          user._id,
          "monthly_statement",
          monthKey,
          legacyRange,
          retryOnly
        );

        if (!eligible) {
          console.log("[monthly_statement] Not eligible");
          continue;
        }

        const transactions = await Transaction.find({
          user: user._id,
        });

        console.log(
          `${String(user.name ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch])}: ${transactions.length} transactions`
        );

        pdfPath = await generateMonthlyStatement(
          user,
          transactions
        );

        console.log("PDF Generated:", pdfPath);

        reservation = await reserveOrRetryEmail(
          user._id,
          "monthly_statement",
          monthKey,
          legacyRange,
          retryOnly
        );

        if (!reservation) {
          console.log("[monthly_statement] Duplicate skipped");
          continue;
        }

        const emailSent = await sendMail(
          user.email,
          "VRinLoop - Monthly Financial Statement",
          `
          <p>Hello ${String(user.name ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch])},</p>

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

        console.log(
          process.env.NODE_ENV === "test" &&
          process.env.ENABLE_TEST_EMAIL !== "true"
            ? "[monthly_statement] Simulated email completed"
            : "[monthly_statement] Email accepted by Brevo"
        );

      } catch (error) {
        if (reservation) {
          try {
            if (accepted) {
              await markEmailUncertain(reservation);
            } else {
              const status = await markEmailFailure(
                reservation, error
              );

              console.error(
                "[monthly_statement] Email outcome:",
                status
              );
            }
          } catch {
            console.error("Reservation status update failed");
          }
        }

        console.error(
          `Monthly Statement failed for ${user.email}:`,
          error.message
        );

      } finally {
        if (pdfPath) {
          try {
            await fs.unlink(pdfPath);

            console.log("Temporary PDF deleted");
          } catch (error) {
            if (error.code !== "ENOENT") {
              console.error(
                "PDF Cleanup Error:",
                error.message
              );
            }
          }
        }
      }
    }

    console.log(`Users Found: ${users.length}`);

  } catch (error) {
    console.error(
      "Monthly Statement Cron Error:",
      error.message
    );
  }
};

module.exports = {
  runMonthlyStatementCron,
};
