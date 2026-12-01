
const fs = require("fs/promises");
const path = require("path");

const sendMail = async (to, subject, html, file = null) => {
  let requestStarted = false;

  try {
    // Controlled email delivery during isolated testing
if (process.env.NODE_ENV === "test") {
  const emailEnabled =
    process.env.ENABLE_TEST_EMAIL === "true";

  const allowedRecipient =
    (process.env.TEST_EMAIL_RECIPIENT || "")
      .trim()
      .toLowerCase();

  const recipient =
    typeof to === "string"
      ? to.trim().toLowerCase()
      : "";

  if (!emailEnabled) {
    console.log("[TEST MODE] Email delivery skipped.");
    return true;
  }

  if (!allowedRecipient || recipient !== allowedRecipient) {
    throw new Error("Test email recipient is not authorized.");
  }

  if (file) {
    throw new Error("Test email attachments are disabled.");
  }

  console.log("[TEST MODE] Approved test email delivery enabled.");
}

    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName =
      process.env.BREVO_SENDER_NAME || "VRinLoop";

    if (!apiKey || !senderEmail) {
      throw new Error("Brevo environment variables are missing");
    }

    if (!to) {
      throw new Error("Recipient email is missing");
    }

    const emailData = {
      sender: {
        name: senderName,
        email: senderEmail,
      },

      to: [
        {
          email: to,
        },
      ],

      subject: subject,

      htmlContent: html,
    };

    // Support PDF statements and feedback attachments
    if (file) {
      const filePath =
        typeof file === "string" ? file : file.path;

      if (!filePath) {
        throw new Error("Attachment file path is missing");
      }

      const fileName =
        file.originalname ||
        file.filename ||
        path.basename(filePath);

      const fileContent = await fs.readFile(filePath);

      emailData.attachment = [
        {
          name: fileName,
          content: fileContent.toString("base64"),
        },
      ];
    }

    requestStarted = true;

    const response = await fetch(
      "https://api.brevo.com/v3/smtp/email",
      {
        method: "POST",

        headers: {
          accept: "application/json",
          "api-key": apiKey,
          "content-type": "application/json",
        },

        body: JSON.stringify(emailData),

        signal: AbortSignal.timeout(15000),
      }
    );

    if (!response.ok) {
      const error = new Error(
        "Brevo API " + response.status
      );

      error.httpStatus = response.status;

      if (response.status === 429) {
        error.deliveryState = "retryable";

        const retryAfter =
          response.headers?.get("retry-after");

        if (retryAfter && retryAfter.trim()) {
          const seconds = Number(retryAfter);

          if (Number.isFinite(seconds) && seconds >= 0) {
            error.retryAfterMs = seconds * 1000;
          } else {
            const retryDate = Date.parse(retryAfter);

            if (Number.isFinite(retryDate)) {
              error.retryAfterMs = Math.max(
                0,
                retryDate - Date.now()
              );
            }
          }
        }
      } else if (
        [400, 401, 403, 404, 422].includes(response.status)
      ) {
        error.deliveryState = "failed";
      } else {
        error.deliveryState = "uncertain";
      }

      throw error;
    }

    const result = await response.json();



    console.log(
      "Email accepted by Brevo:",
      result.messageId
    );

    return true;
  } catch (error) {
    if (!error.deliveryState) {
      error.deliveryState = requestStarted
        ? "uncertain"
        : "failed";
    }

    console.error(
      "Mail Error:",
      error.deliveryState,
      error.httpStatus || ""
    );

    throw error;
  }
};

module.exports = sendMail;
