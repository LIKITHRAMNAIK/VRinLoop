import React, { useState, useId } from "react";
import { formatCurrency } from "../utils/format";

function LoanFinancialSummary({ summary }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const contentId = useId();

  if (!summary) {
    return null;
  }

  const financialCards = [
    {
      label: "Principal Lent",
      value: summary.principal,
      color: "#2563eb",
    },
    {
      label: "EMI Received",
      value: summary.emiPaidAmount,
      color: "#16a34a",
    },
    {
      label: "Penalty Received",
      value: summary.penaltyPaidAmount,
      color: "#0d9488",
    },
    {
      label: "Settlement Received",
      value: summary.settlementAmount,
      color: "#7c3aed",
    },
    {
      label: "Actual Received",
      value: summary.actualReceived,
      color: "#16a34a",
    },
    {
      label: "Outstanding Balance",
      value: summary.outstandingAmount,
      color: "#ea580c",
    },
    {
      label: "Waived Amount",
      value: summary.waivedAmount,
      color: "#64748b",
    },
    {
      label: "Net Cash Position",
      value: summary.netCashPosition,
      color:
        summary.netCashPosition >= 0
          ? "#16a34a"
          : "#dc2626",
    },
    {
      label: "Realized Profit / Loss",
      value: summary.realizedProfitLoss,
      color:
        summary.realizedProfitLoss >= 0
          ? "#16a34a"
          : "#dc2626",
    },
    {
      label: "Projected Profit / Loss",
      value: summary.projectedProfitLoss,
      color:
        summary.projectedProfitLoss >= 0
          ? "#16a34a"
          : "#dc2626",
    },
  ];

  const countCards = [
    {
      label: "Total Loans",
      value: summary.detectedLoans,
      color: "#2563eb",
    },
    {
      label: "Active",
      value: summary.activeLoans,
      color: "#ea580c",
    },
    {
      label: "Completed",
      value: summary.completedLoans,
      color: "#16a34a",
    },
    {
      label: "Settled",
      value: summary.settledLoans,
      color: "#7c3aed",
    },
  ];

  return (
    <section
      className={`loan-financial-summary ${
        isExpanded ? "is-expanded" : "is-collapsed"
      }`}
    >
      {/* MOBILE ONLY DROPDOWN */}
      <button
        type="button"
        className="mobile-payment-toggle loan-financial-toggle"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        aria-controls={contentId}
      >
        <span className="loan-financial-toggle-title">
          Loan Portfolio Overview

          <small>
            {summary.detectedLoans} Loans
            {" · "}
            {summary.activeLoans} Active
            {" · "}
            {summary.settledLoans} Settled
          </small>

          {summary.isComplete !== true && (
            <small className="loan-financial-toggle-warning">
              Financial summary incomplete
            </small>
          )}
        </span>

        <span className="mobile-payment-toggle-right">
          <span
            className="mobile-payment-arrow"
            aria-hidden="true"
          >
            {isExpanded ? "▲" : "▼"}
          </span>
        </span>
      </button>
      <h2 className="loan-financial-heading">
        Loan Portfolio Overview
      </h2>

      <p className="loan-financial-description">
        Loan repayments, settlements and portfolio performance
      </p>

      {summary.isComplete !== true && (
        <div
          className="loan-financial-warning"
          role="alert"
        >
          Financial summary is incomplete.
          {" "}
          {summary.invalidLoanCount} loan record(s)
          require verification. The totals below
          include only validated loans.
        </div>
      )}

      <div
  id={contentId}
  className="loan-financial-content"
>
  <div className="loan-financial-count-grid">
        {countCards.map((item) => (
          <div
            key={item.label}
            className="loan-financial-card"
          >
            <span>{item.label}</span>

            <strong style={{ color: item.color }}>
              {item.value}
            </strong>
          </div>
        ))}
      </div>

      <div className="loan-financial-money-grid">
        {financialCards.map((item) => (
          <div
            key={item.label}
            className="loan-financial-card"
          >
            <span>{item.label}</span>

            <strong style={{ color: item.color }}>
              {formatCurrency(item.value)}
            </strong>
          </div>
        ))}
      </div>

      <div className="loan-financial-footer">
        <span>
          Paid EMIs: {summary.completedEmis}
        </span>

        <span>
          Remaining EMIs: {summary.remainingEmis}
        </span>

        <span>
          Cancelled EMIs: {summary.cancelledEmis}
        </span>
            </div>
      </div>
    </section>
  );
}

export default LoanFinancialSummary;