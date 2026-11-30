import React from "react";
import { getLoanFinancials } from "../utils/loanFinancials";

const money = (amount) =>
  Number(amount).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function SettledLoanCard({
  loan,
  onMoreDetails,
}) {
  let financials;

  try {
    financials = getLoanFinancials(loan);

    if (!financials.isSettled || !financials.isClosed) {
      throw new Error("Invalid settlement record.");
    }
  } catch {
    return (
      <div
        role="alert"
        style={{
          padding: 16,
          marginBottom: 16,
          borderRadius: 12,
          background: "#fef2f2",
          color: "#b91c1c",
        }}
      >
        Unable to validate settlement details for{" "}
        {loan.person_name}. Please refresh and verify
        this record.
      </div>
    );
  }

  const paidPercentage =
    (financials.completedEmis / financials.duration) * 100;

  const cancelledPercentage =
    (financials.cancelledEmis / financials.duration) * 100;

  const fields = [
    {
      label: "Principal",
      value: money(financials.principal),
    },
    {
      label: "Scheduled Repayment",
      value: money(financials.scheduledRepayment),
    },
    {
      label: "EMIs Paid",
      value: `${financials.completedEmis} / ${financials.duration}`,
    },
    {
      label: "EMIs Cancelled",
      value: financials.cancelledEmis,
      color: "#d97706",
    },
    {
      label: "Previous EMI Receipts",
      value: money(financials.emiPaidAmount),
    },
    {
      label: "Penalty Received",
      value: money(financials.penaltyPaidAmount),
    },
    {
      label: "Settlement Amount",
      value: money(financials.settlementAmount),
      color: "#15803d",
    },
    {
      label: "Waived Amount",
      value: money(financials.waivedAmount),
      color: "#d97706",
    },
    {
      label: "Total Received",
      value: money(financials.actualReceived),
      color: "#15803d",
    },
    {
      label: "Final Profit / Loss",
      value: money(financials.finalProfitLoss),
      color:
        financials.finalProfitLoss >= 0
          ? "#15803d"
          : "#dc2626",
    },
    {
      label: "Outstanding Balance",
      value: money(financials.outstandingAmount),
    },
    {
      label: "Settlement Date",
      value: new Date(
        financials.settlementDate
      ).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    },
  ];

  return (
    <div className="settled-loan-card">
      <div className="settled-loan-header">
        <h3>{loan.person_name}</h3>

        <span className="settled-loan-badge">
          Settled
        </span>
      </div>

      <div className="settled-loan-grid">
        {fields.map(({ label, value, color }) => (
          <div
            className="settled-loan-field"
            key={label}
          >
            <span>{label}</span>

            <strong style={{ color }}>
              {value}
            </strong>
          </div>
        ))}
      </div>

      <div className="settled-loan-breakdown">
        <strong>Repayment Breakdown</strong>

        <div
          className="settled-loan-progress"
          role="img"
          aria-label={`${financials.completedEmis} EMIs paid, ${financials.cancelledEmis} EMIs cancelled`}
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

        <div className="settled-loan-legend">
          <span style={{ color: "#7954bd" }}>
            ● {financials.completedEmis} Paid (
            {Math.round(paidPercentage)}%)
          </span>

          <span style={{ color: "#b45309" }}>
            ● {financials.cancelledEmis} Cancelled (
            {Math.round(cancelledPercentage)}%)
          </span>
        </div>
      </div>

      <div className="settled-loan-status">
        <strong>✓ Loan Settled Successfully</strong>
        <span>No further payments required</span>
      </div>

      <button
        type="button"
        className="settled-loan-details"
        onClick={() => onMoreDetails(loan)}
      >
        More Details
      </button>
    </div>
  );
}