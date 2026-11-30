import React from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
} from "@mui/material";
import { getLoanFinancials } from "../utils/loanFinancials";

const money = (amount) =>
  amount.toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function LoanSettlementSuccess({
  loan,
  onClose,
}) {
  if (!loan) return null;

  let financials = null;

  try {
    const result = getLoanFinancials(loan);

    if (result.isSettled && result.isClosed) {
      financials = result;
    }
  } catch {
    financials = null;
  }

  const paidPercentage = financials
    ? (financials.completedEmis / financials.duration) * 100
    : 0;

  const cancelledPercentage = financials
    ? (financials.cancelledEmis / financials.duration) * 100
    : 0;

  return (
    <Dialog
      open={Boolean(loan)}
      disableEscapeKeyDown
      aria-labelledby="settlement-success-title"
      slotProps={{
        paper: {
          sx: {
            width: { xs: "calc(100% - 24px)", sm: 420 },
            maxWidth: 420,
            maxHeight: "90dvh",
            m: 1.5,
            borderRadius: 4,
          },
        },
      }}
    >
      <DialogContent sx={{ p: { xs: 2, sm: 3 } }}>
        {!financials ? (
          <div role="alert">
            The settlement response could not be
            validated. Refresh the loan record before
            attempting another payment.
          </div>
        ) : (
          <>
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  width: 64,
                  height: 64,
                  margin: "0 auto 12px",
                  borderRadius: "50%",
                  background: "#dcfce7",
                  color: "#16a34a",
                  display: "grid",
                  placeItems: "center",
                  fontSize: 36,
                  fontWeight: 800,
                }}
              >
                ✓
              </div>

              <h2
                id="settlement-success-title"
                style={{
                  color: "#15803d",
                  fontSize: 21,
                  margin: "0 0 8px",
                }}
              >
                Loan Settled Successfully!
              </h2>

              <p style={{ overflowWrap: "anywhere" }}>
                {loan.person_name}
              </p>

              <div style={{ color: "#64748b", fontSize: 12 }}>
                Settlement Amount Received
              </div>

              <div
                style={{
                  color: "#15803d",
                  fontSize: 28,
                  fontWeight: 800,
                  margin: "8px 0 18px",
                  overflowWrap: "anywhere",
                }}
              >
                {money(financials.settlementAmount)}
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid #e2e8f0",
                borderBottom: "1px solid #e2e8f0",
                padding: "8px 0",
              }}
            >
              {[
                ["Previous EMI Receipts", financials.emiPaidAmount],
                ["Penalty Received", financials.penaltyPaidAmount],
                ["Waived Amount", financials.waivedAmount, "#d97706"],
                ["Total Received", financials.actualReceived, "#15803d"],
                [
                  "Final Profit / Loss",
                  financials.finalProfitLoss,
                  financials.finalProfitLoss >= 0
                    ? "#15803d"
                    : "#dc2626",
                ],
              ].map(([label, value, color]) => (
                <div
                  key={label}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    padding: "7px 0",
                    fontSize: 13,
                  }}
                >
                  <span style={{ color: "#64748b" }}>
                    {label}
                  </span>

                  <strong style={{ color: color || "#1e293b" }}>
                    {money(value)}
                  </strong>
                </div>
              ))}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: 8,
                textAlign: "center",
                margin: "16px 0",
              }}
            >
              {[
                [
                  "EMIs Paid",
                  `${financials.completedEmis} / ${financials.duration}`,
                  "#7954bd",
                ],
                [
                  "Cancelled",
                  financials.cancelledEmis,
                  "#d97706",
                ],
                [
                  "Balance",
                  money(financials.outstandingAmount),
                  "#15803d",
                ],
              ].map(([label, value, color]) => (
                <div key={label}>
                  <strong
                    style={{
                      display: "block",
                      color,
                      fontSize: 16,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {value}
                  </strong>

                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    {label}
                  </span>
                </div>
              ))}
            </div>

            <div
              role="img"
              aria-label={`${financials.completedEmis} EMIs paid, ${financials.cancelledEmis} cancelled`}
              style={{
                display: "flex",
                height: 9,
                borderRadius: 20,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${paidPercentage}%`,
                  background: "#7954bd",
                }}
              />

              <div
                style={{
                  width: `${cancelledPercentage}%`,
                  background: "#f59e0b",
                }}
              />
            </div>

            <p
              style={{
                textAlign: "center",
                color: "#15803d",
                fontSize: 12,
                marginBottom: 0,
              }}
            >
              Loan closed · No further payments required
            </p>
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 2 }}>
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
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}