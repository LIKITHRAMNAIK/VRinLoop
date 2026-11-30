import React from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
} from "@mui/material";
import { getLoanFinancials } from "../utils/loanFinancials";

const money = (amount) =>
  Number(amount).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatDate = (value) => {
  if (!value) return "Unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unavailable";
  }

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

export default function SettledLoanHistory({
  loan,
  onClose,
}) {
  let financials = null;

  try {
    const result = getLoanFinancials(loan);

    if (result.isSettled && result.isClosed) {
      financials = result;
    }
  } catch {
    financials = null;
  }

  const summary = financials
    ? [
        ["Previous EMI Receipts", financials.emiPaidAmount],
        ["Penalty Collected", financials.penaltyPaidAmount],
        ["Settlement Amount", financials.settlementAmount],
        ["Waived Amount", financials.waivedAmount],
        ["Total Received", financials.actualReceived],
        ["Final Profit / Loss", financials.finalProfitLoss],
        ["Outstanding Balance", financials.outstandingAmount],
      ]
    : [];

  return (
    <Dialog
      open={Boolean(loan)}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby="settled-history-title"
      slotProps={{
        paper: {
          sx: {
            borderRadius: 3,
            maxHeight: "90dvh",
            m: { xs: 1.5, sm: 3 },
            width: {
              xs: "calc(100% - 24px)",
              sm: "100%",
            },
          },
        },
      }}
    >
      <DialogTitle
        id="settled-history-title"
        sx={{
          background:
            "linear-gradient(135deg,#5E35B1,#7E57C2)",
          color: "white",
          fontWeight: 800,
          fontSize: { xs: 18, sm: 24 },
          textAlign: "center",
        }}
      >
        Loan Settlement History
      </DialogTitle>

      <DialogContent
        dividers
        sx={{ p: { xs: 1.5, sm: 3 } }}
      >
        {!financials ? (
          <div role="alert" style={{ color: "#b91c1c" }}>
            Unable to validate settlement details.
            Please refresh and verify this record.
          </div>
        ) : (
          <div className="settled-history">

            {/* LOAN INFORMATION */}
            <section className="settled-history-header">
              <h2>{loan.person_name}</h2>

              <p>{financials.duration} Months</p>

              <div className="settled-history-grid">
                {[
                  ["Principal", money(financials.principal)],
                  [
                    "Scheduled Repayment",
                    money(financials.scheduledRepayment),
                  ],
                  [
                    "EMIs Paid",
                    `${financials.completedEmis} / ${financials.duration}`,
                  ],
                  ["EMIs Cancelled", financials.cancelledEmis],
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
            </section>

            {/* SETTLEMENT STATUS */}
            <section className="settled-history-success">
              <strong>✓ Loan Settled Successfully</strong>

              <span>
                {formatDate(financials.settlementDate)}
              </span>

              <span>No further payments required</span>
            </section>

            {/* FINANCIAL SUMMARY */}
            <section className="settled-history-financial">
              <h3>Final Financial Summary</h3>

              {summary.map(([label, value]) => {
                let color = "#ffffff";

                if (label === "Waived Amount") {
                  color = "#fbbf24";
                }

                if (
                  label === "Settlement Amount" ||
                  label === "Total Received"
                ) {
                  color = "#86efac";
                }

                if (label === "Final Profit / Loss") {
                  color =
                    value >= 0 ? "#86efac" : "#fca5a5";
                }

                return (
                  <div
                    className="settled-history-row"
                    key={label}
                  >
                    <span>{label}</span>

                    <strong style={{ color }}>
                      {money(value)}
                    </strong>
                  </div>
                );
              })}
            </section>

            {/* SEPARATE SETTLEMENT RECORD */}
            <section className="settled-history-record">
              <h3>Settlement Record</h3>

              <strong className="settled-history-amount">
                {money(financials.settlementAmount)}
              </strong>

              <p>
                Settlement Date:{" "}
                {formatDate(financials.settlementDate)}
              </p>

              <p>
                Waived Amount:{" "}
                {money(financials.waivedAmount)}
              </p>

              <p>
                Cancelled EMIs:{" "}
                {financials.cancelledEmis}
              </p>

              <p>
                Reason:{" "}
                {financials.settlementReason ||
                  "No reason provided"}
              </p>
            </section>

            {/* ORIGINAL EMI HISTORY */}
            <section>
              <h3>Original EMI Payment History</h3>

              <p className="settled-history-note">
                Read-only history ·{" "}
                {financials.completedEmis} original payments
              </p>

              {loan.emi_history.length === 0 && (
                <p>No EMI payments recorded.</p>
              )}

              {[...loan.emi_history]
                .sort(
                  (a, b) =>
                    a.month_number - b.month_number
                )
                .map((emi) => (
                  <div
                    className="settled-history-emi"
                    key={emi.month_number}
                  >
                    <div className="settled-history-row">
                      <strong>
                        EMI #{emi.month_number}
                      </strong>

                      <span
                        style={{
                          fontWeight: 700,
                          color:
                            emi.status === "late"
                              ? "#dc2626"
                              : emi.status === "advance"
                                ? "#15803d"
                                : "#2563eb",
                        }}
                      >
                        {emi.status === "late"
                          ? `LATE (${emi.late_days || 0} days)`
                          : emi.status === "advance"
                            ? "ADVANCE"
                            : "PAID"}
                      </span>
                    </div>

                    <p>Amount: {money(emi.amount)}</p>

                    {emi.penalty_amount > 0 && (
                      <p style={{ color: "#dc2626" }}>
                        Penalty: {money(emi.penalty_amount)}
                      </p>
                    )}

                    <p>
                      Paid Date:{" "}
                      {formatDate(emi.paid_date)}
                    </p>
                  </div>
                ))}
            </section>
          </div>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 1.5 }}>
        <Button
          fullWidth
          variant="contained"
          onClick={onClose}
          sx={{
            background: "#6341aa",
            borderRadius: 2,
            textTransform: "none",
            fontWeight: 700,
            py: 1.2,
            "&:hover": {
              background: "#512da8",
            },
          }}
        >
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}