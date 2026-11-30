import React, { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import API from "../services/api";
import { formatCurrency } from "../utils/format";
import { getLoanFinancials } from "../utils/loanFinancials";
import SettledLoanCard from "../components/SettledLoanCard";
import SettledLoanHistory from "../components/SettledLoanHistory";
import {
  getToken,
  getSessionId,
  isCurrentSession,
} from "../utils/session";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
} from "@mui/material";

import {
  toPaise,
  fromPaise,
  safeAdd,
} from "../utils/money";
function LoanProfile({
  data,
  refresh,
  onPaymentSuccess,
  onSettlementSuccess,
}) {
  const navigate = useNavigate();

  const [sessionToken] = useState(getToken);
  const [sessionId] = useState(getSessionId);
  const mutationRef = useRef(false);

  const [openHistory, setOpenHistory] = useState(null);
  const [deleteLoanId, setDeleteLoanId] = useState(null);
  const [emiCounts, setEmiCounts] = useState({});
  const [emiPenalties, setEmiPenalties] = useState({});

  const [editHistory, setEditHistory] = useState(null);

  const [editDate, setEditDate] = useState("");

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const loans = Array.isArray(data)
  ? data
  : data
    ? [data]
    : [];


const [paymentConfirmation, setPaymentConfirmation] = useState(null);
const [paymentSubmitting, setPaymentSubmitting] = useState(false);
const [settlementLoan, setSettlementLoan] = useState(null);
const [settlementAmount, setSettlementAmount] = useState("");
const [settlementReason, setSettlementReason] = useState("");
const [settlementSubmitting, setSettlementSubmitting] = useState(false);
const [settlementReview, setSettlementReview] = useState(false);

let settlementPreview = null;
let settlementError = "";

if (settlementLoan) {
  try {
    if (
      !/^\d+(\.\d{1,2})?$/.test(
        settlementAmount.trim()
      )
    ) {
      throw new Error(
        "Enter a valid amount with up to two decimal places."
      );
    }

    const financials = settlementLoan.financials;

    const amountPaise = toPaise(
      Number(settlementAmount)
    );

    const outstandingPaise = toPaise(
      financials.outstandingAmount
    );

    if (amountPaise > outstandingPaise) {
      throw new Error(
        "Settlement cannot exceed the outstanding balance."
      );
    }

    const waivedPaise = safeAdd(
      outstandingPaise,
      -amountPaise
    );

    const repaymentPaise = safeAdd(
      toPaise(financials.emiPaidAmount),
      amountPaise
    );

    const receivedPaise = safeAdd(
      repaymentPaise,
      toPaise(financials.penaltyPaidAmount)
    );

    const profitLossPaise = safeAdd(
      receivedPaise,
      -toPaise(financials.principal)
    );

    settlementPreview = {
      amount: fromPaise(amountPaise),
      waivedAmount: fromPaise(waivedPaise),
      actualRepayment: fromPaise(repaymentPaise),
      actualReceived: fromPaise(receivedPaise),
      finalProfitLoss: fromPaise(profitLossPaise),
      cancelledEmis: financials.remainingEmis,
    };
  } catch (error) {
    settlementError =
      error.message || "Invalid settlement amount.";
  }
}

const formatSettlementMoney = (amount) =>
  Number(amount).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const openSettlementDialog = (tx) => {
  if (
    mutationRef.current ||
    paymentSubmitting ||
    settlementSubmitting ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  const currentLoan = loans.find(
    (loan) => loan._id === tx._id
  );

  if (
    !currentLoan ||
    currentLoan.status === "paid" ||
    currentLoan.loan_settlement ||
    currentLoan.remaining_emi <= 0
  ) {
    alert("This loan is no longer eligible for settlement.");
    return;
  }

  try {
    const financials = getLoanFinancials(currentLoan);

    if (
      financials.isClosed ||
      financials.outstandingAmount <= 0 ||
      !Number.isSafeInteger(currentLoan.__v) ||
      currentLoan.__v < 0
    ) {
      throw new Error("Invalid loan state.");
    }

    setSettlementLoan({
      loanId: currentLoan._id,
      personName: currentLoan.person_name,
      version: currentLoan.__v,
      financials,
    });

    setSettlementAmount(
      String(financials.outstandingAmount)
    );

    setSettlementReason("");
    setSettlementReview(false);
    setOpenHistory(null);

  } catch {
    alert(
      "Unable to validate loan details. Please refresh before closing this loan."
    );
  }
};

const confirmLoanSettlement = async () => {
  if (
    mutationRef.current ||
    settlementSubmitting ||
    paymentSubmitting ||
    !settlementLoan ||
    !settlementPreview ||
    !settlementReview ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  const currentLoan = loans.find(
    (loan) => loan._id === settlementLoan.loanId
  );

  const financials = settlementLoan.financials;

  // Verify that the reviewed loan has not changed
  if (
    !currentLoan ||
    currentLoan.status === "paid" ||
    currentLoan.loan_settlement ||
    currentLoan.__v !== settlementLoan.version ||
    currentLoan.completed_emi !== financials.completedEmis ||
    currentLoan.remaining_emi !== financials.remainingEmis ||
    currentLoan.emi_amount !== financials.emiAmount
  ) {
    setSettlementLoan(null);
    setSettlementReview(false);

    alert(
      "Loan details have changed. Please review the updated loan before closing it."
    );

    refresh();
    return;
  }

  if (settlementReason.trim().length > 500) {
    alert("Settlement reason cannot exceed 500 characters.");
    return;
  }

  // Prevent duplicate submissions
  mutationRef.current = true;
  setSettlementSubmitting(true);

  try {
    const response = await API.put(
      `/close-loan/${settlementLoan.loanId}`,
      {
        settlementAmount: settlementPreview.amount,
        reason: settlementReason.trim(),
        expectedCompletedEmi: financials.completedEmis,
        expectedRemainingEmi: financials.remainingEmis,
        expectedEmiAmount: financials.emiAmount,
        expectedVersion: settlementLoan.version,
      }
    );

    // Reject responses from previous sessions
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    const closedLoan = response.data;
    const closedFinancials = getLoanFinancials(closedLoan);

    if (
      closedLoan._id !== settlementLoan.loanId ||
      !closedFinancials.isSettled ||
      !closedFinancials.isClosed ||
      closedFinancials.outstandingAmount !== 0 ||
      closedFinancials.settlementAmount !== settlementPreview.amount ||
      closedFinancials.completedEmis !== financials.completedEmis ||
      closedFinancials.cancelledEmis !== financials.remainingEmis ||
      closedFinancials.waivedAmount !== settlementPreview.waivedAmount ||
      closedFinancials.actualReceived !== settlementPreview.actualReceived
    ) {
      throw new Error("Unexpected settlement response.");
    }

    setSettlementLoan(null);
    setSettlementReview(false);
    setSettlementAmount("");
    setSettlementReason("");
    setOpenHistory(null);

    onSettlementSuccess?.(closedLoan);

refresh();

  } catch (error) {
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    const status = error.response?.status;

    setSettlementLoan(null);
    setSettlementReview(false);

    if (status === 409) {
      alert(
        "Loan details have changed or the loan is already closed. Please review the updated records."
      );
    } else if (status === 400) {
      alert(
        error.response?.data?.message ||
        "Invalid settlement details."
      );
    } else if (status === 404) {
      alert("Loan not found. Please review the updated loan list.");
    } else {
      alert(
        "Unable to confirm settlement. Refresh and verify the loan status before attempting another settlement."
      );
    }

    refresh();

  } finally {
    mutationRef.current = false;
    setSettlementSubmitting(false);
  }
};

const openPaymentConfirmation = (tx) => {
  if (
  mutationRef.current ||
  paymentSubmitting ||
  settlementSubmitting ||
  settlementLoan ||
  tx.loan_settlement ||
  !isCurrentSession(sessionToken, sessionId)
) {
    return;
  }

  const emiCount = Number(emiCounts[tx._id] ?? 1);
  const penaltyAmount = Number(emiPenalties[tx._id] || 0);
  const emiAmount = Number(tx.emi_amount || 0);
  const completedEmi = Number(tx.completed_emi || 0);
  const remainingEmi = Number(tx.remaining_emi || 0);

  // Validate selected EMI count
  if (
  tx.status === "paid" ||
  !Number.isSafeInteger(emiCount) ||
  !Number.isSafeInteger(tx.remaining_emi) ||
  !Number.isSafeInteger(tx.completed_emi) ||
  tx.completed_emi < 0 ||
  emiCount < 1 ||
  emiCount > tx.remaining_emi
) {
  alert("Please select a valid number of EMIs.");
  return;
}

  // Validate payment amounts
  if (
    !Number.isFinite(penaltyAmount) ||
    penaltyAmount < 0 ||
    !Number.isFinite(emiAmount) ||
    emiAmount <= 0
  ) {
    alert("Please enter a valid payment amount.");
    return;
  }

  // Prepare selected EMI numbers
  const selectedEmis = Array.from(
    { length: emiCount },
    (_, index) => ({
      emiNumber: completedEmi + index + 1,
      amount: emiAmount,
      penalty: penaltyAmount,
      total: emiAmount + penaltyAmount,
    })
  );

  const emiSubtotal = emiAmount * emiCount;
  const totalPenalty = penaltyAmount * emiCount;
  const totalAmount = emiSubtotal + totalPenalty;

  setPaymentConfirmation({
    loanId: tx._id,
    personName: tx.person_name,
    type: tx.type,
    emiCount,
    emiAmount,
    penaltyAmount,
    completedEmi,
    remainingEmi,
    selectedEmis,
    emiSubtotal,
    totalPenalty,
    totalAmount,
    remainingAfterPayment: remainingEmi - emiCount,
  });
};

  const payLoanEmi = async (id, confirmation) => {
  if (
    mutationRef.current ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  mutationRef.current = true;

  try {
    const response = await API.put(`/loan-emi/${id}`, {
  emiCount: confirmation.emiCount,
  penaltyAmount: confirmation.penaltyAmount,
  expectedCompletedEmi: confirmation.completedEmi,
  expectedRemainingEmi: confirmation.remainingEmi,
  expectedEmiAmount: confirmation.emiAmount,
});

    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    onPaymentSuccess(response.data);

refresh();
  } catch (error) {
  if (!isCurrentSession(sessionToken, sessionId)) {
    return;
  }

  const status = error.response?.status;

  if (status === 409) {
    alert(
      "Loan details have changed. Please review the updated loan before making another payment."
    );

    refresh();
    return;
  }

  if (status === 400) {
    alert(
      error.response?.data?.message ||
      "Invalid payment details. Please check and try again."
    );

    refresh();
    return;
  }

  if (status === 404) {
    alert("Loan not found. Please check the updated loan list.");

    refresh();
    return;
  }

  alert(
    "Unable to confirm EMI payment. Please refresh and check before retrying."
  );
} finally {
    mutationRef.current = false;
  }
};

  const renderCard = (tx) => {
  if (tx.loan_settlement) {
    return (
      <SettledLoanCard
        key={tx._id}
        loan={tx}
        onMoreDetails={setOpenHistory}
      />
    );
  }

  const paidMonths = tx.completed_emi || 0;

    const totalMonths = tx.loan_duration || 1;

    const progress = Math.min((paidMonths / totalMonths) * 100, 100);

    const remainingMonths = tx.remaining_emi || 0;

    const dueDate = new Date(tx.due_date);

    dueDate.setHours(0, 0, 0, 0);

    const isOverdue = dueDate < today && tx.status !== "paid";

    const diffTime = today - dueDate;

    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    const isDueToday = diffDays === 0;

    const isUpcoming = diffDays < 0 && Math.abs(diffDays) <= 3;

    return (
  <div
    className="mobile-loan-card"
    key={tx._id}
    style={{
      padding: 15,
      borderRadius: 12,
          background: isOverdue ? "#ffe5e5" : "#ede7f6",

          border: isOverdue ? "2px solid #f44336" : "1px solid #d1c4e9",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <h3
            onClick={() => {
  if (!isCurrentSession(sessionToken, sessionId)) {
    return;
  }

  navigate(`/profile/${encodeURIComponent(tx.person_name)}`);
}}
            style={{
              margin: 0,
              color: "#4527A0",
              cursor: "pointer",
            }}
          >
            {tx.person_name}
          </h3>

          <span
            style={{
              background: tx.type === "incoming" ? "#4CAF50" : "#f44336",

              color: "white",
              padding: "4px 10px",
              borderRadius: 10,
              fontSize: 12,
              fontWeight: "bold",
            }}
          >
            {tx.type === "incoming" ? "IN" : "OUT"}
          </span>
        </div>

        <p>
          <b>Principal:</b> {formatCurrency(tx.principal_amount)}
        </p>

        <p>
          <b>EMI:</b> {formatCurrency(tx.emi_amount || 0)}
        </p>

        <p>
          <b>Duration:</b> {tx.loan_duration || 0} months
        </p>

        <p>
          <b>Paid Months:</b> {paidMonths}
        </p>

        <p>
          <b>Remaining:</b> {remainingMonths}
        </p>
        <p>
          <b>Balance Amount:</b>{" "}
          {formatCurrency(remainingMonths * (tx.emi_amount || 0))}
        </p>

        <p>
          <b>Start Date:</b>{" "}
          <span
            style={{
              color: "#4CAF50",
              fontWeight: "bold",
            }}
          >
            {new Date(tx.start_date).toDateString()}
          </span>
        </p>

        <div style={{ marginTop: 10 }}>
          {/* OVERDUE */}

          {isOverdue && (
            <div
              style={{
                background: "#fee2e2",
                color: "#dc2626",
                padding: "8px 12px",
                borderRadius: 10,
                fontWeight: "bold",
                marginBottom: 10,
                display: "inline-block",
              }}
            >
              🔴 Overdue by {diffDays} day
              {diffDays > 1 ? "s" : ""}
            </div>
          )}

          {/* DUE TODAY */}

          {isDueToday && !isOverdue && (
            <div
              style={{
                background: "#ffedd5",
                color: "#ea580c",
                padding: "8px 12px",
                borderRadius: 10,
                fontWeight: "bold",
                marginBottom: 10,
                display: "inline-block",
              }}
            >
              ⚠ Due Today
            </div>
          )}

          {/* UPCOMING */}

          {isUpcoming && !isOverdue && (
            <div
              style={{
                background: "#fef9c3",
                color: "#ca8a04",
                padding: "8px 12px",
                borderRadius: 10,
                fontWeight: "bold",
                marginBottom: 10,
                display: "inline-block",
              }}
            >
              🟡 Due in {Math.abs(diffDays)} day
              {Math.abs(diffDays) > 1 ? "s" : ""}
            </div>
          )}

          {/* DUE DATE */}

          <p
            style={{
              margin: 0,
              color: isOverdue ? "#dc2626" : "#111827",

              fontWeight: isOverdue ? "bold" : "normal",
            }}
          >
            <b>Due Date:</b> {new Date(tx.due_date).toDateString()}
          </p>
        </div>

        <div
          style={{
            marginTop: 15,
          }}
        >
          <div
            style={{
              height: 14,
              background: "#d1c4e9",
              borderRadius: 20,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${progress}%`,
                height: "100%",
                background: progress === 100 ? "#4CAF50" : "#7E57C2",

                transition: "0.3s",
              }}
            />
          </div>

          <p
            style={{
              marginTop: 6,
              fontWeight: "bold",
              color: "#5E35B1",
            }}
          >
            {progress.toFixed(0)}% Completed
          </p>
        </div>

        {tx.status !== "paid" && (
  <div className="loan-emi-actions">

    <div className="loan-emi-action-row">

      {/* Combined EMI Input and Pay Button */}
      <div className="loan-emi-payment-box">

        <div className="loan-emi-input-box">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={tx.remaining_emi}
            step={1}
            aria-label="Number of EMIs to pay"
            placeholder="1"
            className="loan-emi-count-input"
            value={emiCounts[tx._id] ?? 1}
            onChange={(e) =>
              setEmiCounts((prev) => ({
                ...prev,
                [tx._id]: e.target.value,
              }))
            }
          />

          <span className="loan-emi-suffix">
            {Number(emiCounts[tx._id] ?? 1) === 1
              ? "EMI"
              : "EMIs"}
          </span>
        </div>

        <button
          type="button"
          className="loan-emi-pay-button"
          onClick={() => openPaymentConfirmation(tx)}
        >
          Pay EMI
        </button>

      </div>

      {/* Separate More Details Button */}
      <button
        type="button"
        className="loan-emi-details-button"
        onClick={() => setOpenHistory(tx)}
      >
        More Details
      </button>

    </div>

    {/* Optional Overdue Penalty */}
    {isOverdue && (
      <input
        type="number"
        placeholder="Penalty (optional)"
        aria-label="Optional penalty amount"
        className="loan-emi-penalty-input"
        value={emiPenalties[tx._id] || ""}
        onChange={(e) =>
          setEmiPenalties({
            ...emiPenalties,
            [tx._id]: e.target.value,
          })
        }
        style={{
          width: "100%",
          padding: 10,
          borderRadius: 10,
          border: "1px solid #d1d5db",
          fontWeight: "bold",
          boxSizing: "border-box",
        }}
      />
    )}

  </div>
)}

        {tx.status === "paid" && (
          <div
            style={{
              marginTop: 12,
            }}
          >
            <div
              style={{
                background: "#4CAF50",
                color: "white",
                padding: 8,
                borderRadius: 8,
                textAlign: "center",
                fontWeight: "bold",
                marginBottom: 10,
              }}
            >
              Loan Completed
            </div>

            <button
              onClick={() => setOpenHistory(tx)}
              style={{
                width: "100%",
                background: "#9575CD",
                color: "white",
                border: "none",
                padding: 10,
                borderRadius: 8,
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              More Details
            </button>
          </div>
        )}
      </div>
    );
  };

 const handleDeleteLoan = async () => {
  if (
    mutationRef.current ||
    !deleteLoanId ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  mutationRef.current = true;

  try {
    await API.delete(`/delete/${deleteLoanId}`);

    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    setDeleteLoanId(null);

    setOpenHistory(null);

    refresh();
  } catch {
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    alert(
      "Unable to confirm loan deletion. Please refresh and check before retrying."
    );
  } finally {
    mutationRef.current = false;
  }
};

    if (!isCurrentSession(sessionToken, sessionId)) {
    return null;
  }

  return (
    <div>
      <div>
  {loans.map((loan) => renderCard(loan))}
</div>
      {editHistory && (
        <div
          onClick={() => setEditHistory(null)}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 6000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              width: "350px",
              borderRadius: 16,
              padding: 25,
            }}
          >
            <h2
              style={{
                color: "#5E35B1",
                marginBottom: 20,
              }}
            >
              Edit EMI Date
            </h2>

            <input
              type="date"
              value={editDate}
              onChange={(e) => setEditDate(e.target.value)}
              style={{
                width: "100%",
                padding: 12,
                borderRadius: 10,
                border: "1px solid #ccc",
                marginBottom: 20,
              }}
            />

            <div
              style={{
                display: "flex",
                gap: 10,
              }}
            >
              <button
                onClick={async () => {
  if (
    mutationRef.current ||
    !editHistory ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  mutationRef.current = true;

  try {
    await API.put(`/loan-history-date`, {
      txId: editHistory.txId,
      emiIndex: editHistory.emiIndex,
      paid_date: editDate,
    });

    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    alert("Updated ✅");

    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    setEditHistory(null);

    refresh();
  } catch {
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    alert(
      "Unable to confirm EMI date update. Please refresh and check before retrying."
    );
  } finally {
    mutationRef.current = false;
  }
}}
                style={{
                  flex: 1,
                  background: "#5E35B1",
                  color: "white",
                  border: "none",
                  padding: 12,
                  borderRadius: 10,
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Save
              </button>

              <button
                onClick={() => setEditHistory(null)}
                style={{
                  flex: 1,
                  background: "#f44336",
                  color: "white",
                  border: "none",
                  padding: 12,
                  borderRadius: 10,
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {openHistory?.loan_settlement &&
  isCurrentSession(sessionToken, sessionId) && (
    <SettledLoanHistory
      loan={openHistory}
      onClose={() => setOpenHistory(null)}
    />
  )}

{openHistory &&
  !openHistory.loan_settlement &&
  (() => {
    const analytics = openHistory?.emi_history || [];

          let totalPaid = 0;

          let totalPenalty = 0;

          let latePayments = 0;

          let advancePayments = 0;

          let onTimePayments = 0;

          analytics.forEach((emi) => {
            totalPaid += emi.amount || 0;

            totalPenalty += emi.penalty_amount || 0;

            if (emi.status === "late") {
              latePayments++;
            } else if (emi.status === "advance") {
              advancePayments++;
            } else {
              onTimePayments++;
            }
          });

          const paymentScore =
            analytics.length === 0
              ? 100
              : Math.round(
                  ((onTimePayments + advancePayments) / analytics.length) * 100,
                );

          const nextEmiDate = new Date(openHistory.due_date);

          nextEmiDate.setHours(0, 0, 0, 0);

          const currentDate = new Date();

          currentDate.setHours(0, 0, 0, 0);

          const nextEmiDiff = Math.ceil(
            (nextEmiDate - currentDate) / (1000 * 60 * 60 * 24),
          );

          const isNextOverdue = nextEmiDiff < 0;

          const isDueToday = nextEmiDiff === 0;

          const riskLevel =
            paymentScore >= 80 ? "LOW" : paymentScore >= 50 ? "MEDIUM" : "HIGH";

          return (
            <div
              onClick={() => setOpenHistory(null)}
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                width: "100%",
                height: "100%",
                background: "rgba(0,0,0,0.5)",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                zIndex: 5000,
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "white",
                  width: "500px",
                  maxHeight: "80vh",
                  overflowY: "auto",
                  borderRadius: 18,
                  padding: 25,
                }}
              >
                <div
                  style={{
                    background: "linear-gradient(135deg,#5E35B1,#7E57C2)",
                    borderRadius: 22,
                    padding: 24,
                    color: "white",
                    marginBottom: 20,
                    boxShadow: "0 10px 25px rgba(94,53,177,0.25)",
                  }}
                >
                  {/* HEADER */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 15,
                    }}
                  >
                    <div>
                      <h2
                        style={{
                          margin: 0,
                          fontSize: 28,
                        }}
                      >
                        💳 Loan EMI History
                      </h2>

                      <p
                        style={{
                          marginTop: 8,
                          color: "#e9d5ff",
                          fontSize: 14,
                        }}
                      >
                        Complete repayment analytics & EMI tracking
                      </p>
                    </div>

                    <div
                      style={{
                        background: "rgba(255,255,255,0.15)",
                        padding: "10px 18px",
                        borderRadius: 14,
                        fontWeight: "bold",
                        fontSize: 14,
                      }}
                    >
                      {openHistory.loan_duration} Months
                    </div>
                  </div>

                  {/* INFO GRID */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))",
                      gap: 16,
                      marginTop: 25,
                    }}
                  >
                    <div
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        padding: 16,
                        borderRadius: 16,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          color: "#ddd6fe",
                        }}
                      >
                        Name
                      </p>

                      <h3
                        style={{
                          marginTop: 8,
                          marginBottom: 0,
                        }}
                      >
                        {openHistory.person_name}
                      </h3>
                    </div>

                    <div
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        padding: 16,
                        borderRadius: 16,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          color: "#ddd6fe",
                        }}
                      >
                        Principal
                      </p>

                      <h3
                        style={{
                          marginTop: 8,
                          marginBottom: 0,
                        }}
                      >
                        {formatCurrency(openHistory.principal_amount)}
                      </h3>
                    </div>

                    <div
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        padding: 16,
                        borderRadius: 16,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          color: "#ddd6fe",
                        }}
                      >
                        Completed
                      </p>

                      <h3
                        style={{
                          marginTop: 8,
                          marginBottom: 0,
                        }}
                      >
                        {openHistory.completed_emi}
                      </h3>
                    </div>

                    <div
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        padding: 16,
                        borderRadius: 16,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          color: "#ddd6fe",
                        }}
                      >
                        Remaining
                      </p>

                      <h3
                        style={{
                          marginTop: 8,
                          marginBottom: 0,
                        }}
                      >
                        {openHistory.remaining_emi}
                      </h3>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 20,
                    marginBottom: 20,
                    padding: 22,
                    borderRadius: 22,

                    background: isNextOverdue
                      ? "linear-gradient(135deg,#7f1d1d,#dc2626)"
                      : isDueToday
                        ? "linear-gradient(135deg,#9a3412,#f97316)"
                        : "linear-gradient(135deg,#0F172A,#1E293B)",

                    color: "white",

                    boxShadow: "0 10px 25px rgba(0,0,0,0.15)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 15,
                    }}
                  >
                    <div>
                      <p
                        style={{
                          margin: 0,
                          color: "#cbd5e1",
                          fontSize: 13,
                        }}
                      >
                        📅 Next EMI Date
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                        }}
                      >
                        {nextEmiDate.toDateString()}
                      </h2>
                    </div>

                    <div
                      style={{
                        textAlign: "right",
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          color: "#cbd5e1",
                        }}
                      >
                        Risk Level
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,

                          color:
                            riskLevel === "LOW"
                              ? "#4ade80"
                              : riskLevel === "MEDIUM"
                                ? "#facc15"
                                : "#f87171",
                        }}
                      >
                        {riskLevel}
                      </h2>
                    </div>
                  </div>

                  {/* STATUS */}

                  <div
                    style={{
                      marginTop: 20,
                      padding: 14,
                      borderRadius: 16,

                      background: "rgba(255,255,255,0.1)",

                      fontWeight: "bold",
                      fontSize: 15,
                    }}
                  >
                    {isNextOverdue
                      ? `🔴 Overdue by ${Math.abs(nextEmiDiff)} day${Math.abs(nextEmiDiff) > 1 ? "s" : ""}`
                      : isDueToday
                        ? "⚠ EMI Due Today"
                        : `🟢 Due in ${nextEmiDiff} day${nextEmiDiff > 1 ? "s" : ""}`}
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 25,
                    borderRadius: 24,
                    padding: 24,
                    background: "linear-gradient(135deg,#0F172A,#1E293B)",
                    color: "white",
                    boxShadow: "0 12px 30px rgba(0,0,0,0.15)",
                  }}
                >
                  {/* HEADER */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 15,
                      marginBottom: 24,
                    }}
                  >
                    <div>
                      <h3
                        style={{
                          margin: 0,
                          fontSize: 26,
                        }}
                      >
                        📊 Loan Analytics
                      </h3>

                      <p
                        style={{
                          marginTop: 8,
                          color: "#cbd5e1",
                          fontSize: 14,
                        }}
                      >
                        Repayment behaviour & performance insights
                      </p>
                    </div>

                    <div
                      style={{
                        background:
                          paymentScore >= 80
                            ? "rgba(34,197,94,0.18)"
                            : paymentScore >= 50
                              ? "rgba(234,179,8,0.18)"
                              : "rgba(239,68,68,0.18)",

                        color:
                          paymentScore >= 80
                            ? "#4ade80"
                            : paymentScore >= 50
                              ? "#facc15"
                              : "#f87171",

                        padding: "10px 18px",
                        borderRadius: 14,
                        fontWeight: "bold",
                        fontSize: 16,
                      }}
                    >
                      Score: {paymentScore}%
                    </div>
                  </div>

                  {/* GRID */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))",
                      gap: 18,
                    }}
                  >
                    {/* TOTAL PAID */}
                    <div
                      style={{
                        background: "rgba(255,255,255,0.08)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#cbd5e1",
                          fontSize: 13,
                        }}
                      >
                        Total Paid
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                        }}
                      >
                        {formatCurrency(totalPaid)}
                      </h2>
                    </div>

                    {/* PENALTY */}
                    <div
                      style={{
                        background: "rgba(239,68,68,0.12)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#fecaca",
                          fontSize: 13,
                        }}
                      >
                        Penalty Collected
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                          color: "#f87171",
                        }}
                      >
                        {formatCurrency(totalPenalty)}
                      </h2>
                    </div>

                    {/* ADVANCE */}
                    <div
                      style={{
                        background: "rgba(34,197,94,0.12)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#bbf7d0",
                          fontSize: 13,
                        }}
                      >
                        🟢 Advance Payments
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                          color: "#4ade80",
                        }}
                      >
                        {advancePayments}
                      </h2>
                    </div>

                    {/* ON TIME */}
                    <div
                      style={{
                        background: "rgba(59,130,246,0.12)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#bfdbfe",
                          fontSize: 13,
                        }}
                      >
                        🔵 On-Time Payments
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                          color: "#60a5fa",
                        }}
                      >
                        {onTimePayments}
                      </h2>
                    </div>

                    {/* LATE */}
                    <div
                      style={{
                        background: "rgba(239,68,68,0.12)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#fecaca",
                          fontSize: 13,
                        }}
                      >
                        🔴 Late Payments
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                          color: "#f87171",
                        }}
                      >
                        {latePayments}
                      </h2>
                    </div>

                    {/* EMI HEALTH */}
                    <div
                      style={{
                        background: "linear-gradient(135deg,#7C3AED,#9333EA)",
                        padding: 18,
                        borderRadius: 18,
                      }}
                    >
                      <p
                        style={{
                          margin: 0,
                          color: "#e9d5ff",
                          fontSize: 13,
                        }}
                      >
                        EMI Health
                      </p>

                      <h2
                        style={{
                          marginTop: 10,
                          marginBottom: 0,
                        }}
                      >
                        {paymentScore >= 80
                          ? "Excellent"
                          : paymentScore >= 50
                            ? "Average"
                            : "Risky"}
                      </h2>
                    </div>
                  </div>
                </div>

                {openHistory.emi_history?.length > 0 ? (
                  openHistory.emi_history.map((emi, index) => (
                    <div
                      key={index}
                      style={{
                        padding: 14,
                        borderRadius: 12,
                        background: "#f3ecff",
                        marginBottom: 12,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <p
                          style={{
                            margin: 0,
                            fontWeight: "bold",
                          }}
                        >
                          EMI #{emi.month_number}
                        </p>

                        <div
                          style={{
                            padding: "6px 12px",
                            borderRadius: 20,
                            fontSize: 12,
                            fontWeight: "bold",

                            background:
                              emi.status === "late"
                                ? "#fee2e2"
                                : emi.status === "advance"
                                  ? "#dcfce7"
                                  : "#dbeafe",

                            color:
                              emi.status === "late"
                                ? "#dc2626"
                                : emi.status === "advance"
                                  ? "#16a34a"
                                  : "#2563eb",
                          }}
                        >
                          {emi.status === "late"
                            ? `🔴 LATE (${emi.late_days || 0} day${(emi.late_days || 0) > 1 ? "s" : ""})`
                            : emi.status === "advance"
                              ? "🟢 ADVANCE"
                              : "🔵 PAID"}
                        </div>
                      </div>

                      <p>Amount: {formatCurrency(emi.amount)}</p>
                      {emi.penalty_amount > 0 && (
                        <p
                          style={{
                            color: "#dc2626",
                            fontWeight: "bold",
                            marginTop: 6,
                          }}
                        >
                          Penalty: {formatCurrency(emi.penalty_amount)}
                        </p>
                      )}

                      <p>
                        Paid Date:{" "}
                        {emi.paid_date
                          ? new Date(emi.paid_date).toDateString()
                          : "N/A"}
                      </p>

                      <button
                        onClick={() => {
                          setEditHistory({
                            txId: openHistory._id,
                            emiIndex: index,
                          });

                          setEditDate(
                            emi.paid_date ? emi.paid_date.substring(0, 10) : "",
                          );
                        }}
                        style={{
                          background: "#5E35B1",
                          color: "white",
                          border: "none",
                          padding: "8px 14px",
                          borderRadius: 8,
                          cursor: "pointer",
                          marginTop: 8,
                        }}
                      >
                        Edit Date
                      </button>
                    </div>
                  ))
                ) : (
                  <p>No EMI history found</p>
                )}

                {openHistory.status !== "paid" &&
  !openHistory.loan_settlement &&
  openHistory.remaining_emi > 0 && (
    <button
      type="button"
      disabled={settlementSubmitting || paymentSubmitting}
      onClick={() => openSettlementDialog(openHistory)}
      style={{
        width: "100%",
        marginTop: 20,
        padding: 14,
        border: "1px solid #fecaca",
        borderRadius: 12,
        background: "#fee2e2",
        color: "#b91c1c",
        fontWeight: "bold",
        fontSize: 15,
        cursor: "pointer",
      }}
    >
      Close Loan
    </button>
)}

                <button
                  onClick={() => setDeleteLoanId(openHistory._id)}
                  style={{
                    width: "100%",
                    marginTop: 20,
                    padding: 12,
                    border: "none",
                    borderRadius: 10,
                    background: "#dc2626",
                    color: "white",
                    fontWeight: "bold",
                    cursor: "pointer",
                  }}
                >
                  Delete Loan
                </button>

                <button
                  onClick={() => setOpenHistory(null)}
                  style={{
                    width: "100%",
                    marginTop: 15,
                    padding: 12,
                    border: "none",
                    borderRadius: 10,
                    background: "#f44336",
                    color: "white",
                    fontWeight: "bold",
                    cursor: "pointer",
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      {deleteLoanId && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 9999,
          }}
        >
          <div
            style={{
              background: "white",
              borderRadius: 24,
              padding: 30,
              width: "400px",
              textAlign: "center",
              boxShadow: "0 15px 40px rgba(0,0,0,0.2)",
            }}
          >
            <div
              style={{
                width: 80,
                height: 80,
                borderRadius: "50%",
                background: "#fee2e2",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                margin: "0 auto 20px",
                fontSize: 36,
              }}
            >
              🗑
            </div>

            <h2
              style={{
                marginTop: 0,
                color: "#991b1b",
              }}
            >
              Delete Loan?
            </h2>

            <p
              style={{
                color: "#64748b",
                lineHeight: 1.6,
              }}
            >
              This loan and all EMI history will be permanently removed.
            </p>

            <div
              style={{
                display: "flex",
                gap: 12,
                marginTop: 25,
              }}
            >
              <button
                onClick={() => setDeleteLoanId(null)}
                style={{
                  flex: 1,
                  padding: "12px",
                  borderRadius: 12,
                  border: "none",
                  background: "#e2e8f0",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Cancel
              </button>

              <button
                onClick={handleDeleteLoan}
                style={{
                  flex: 1,
                  padding: "12px",
                  borderRadius: 12,
                  border: "none",
                  background: "#dc2626",
                  color: "white",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LOAN SETTLEMENT DIALOG */}
<Dialog
  open={Boolean(settlementLoan)}
  onClose={() => {
    if (!settlementSubmitting && !mutationRef.current) {
      setSettlementLoan(null);
      setSettlementReview(false);
    }
  }}
  fullWidth
  maxWidth="sm"
  aria-labelledby="settlement-dialog-title"
  slotProps={{
    paper: {
      sx: {
        borderRadius: "20px",
        margin: { xs: "12px", sm: "24px" },
        width: {
          xs: "calc(100% - 24px)",
          sm: "100%",
        },
      },
    },
  }}
>
  {settlementLoan && (
    <>
      <DialogTitle
        id="settlement-dialog-title"
        sx={{
          background:
            "linear-gradient(135deg,#991b1b,#dc2626)",
          color: "white",
          textAlign: "center",
          fontWeight: 800,
        }}
      >
        {settlementReview
          ? "Review Loan Settlement"
          : "Close Loan"}
      </DialogTitle>

      <DialogContent
        sx={{
          padding: { xs: "16px", sm: "24px" },
          overflowY: "auto",
        }}
      >
        <div
          style={{
            background: "#f5f3ff",
            borderRadius: 14,
            padding: 16,
            marginTop: 16,
            marginBottom: 16,
            overflowWrap: "anywhere",
          }}
        >
          <h3
            style={{
              margin: "0 0 14px",
              color: "#4527a0",
            }}
          >
            {settlementLoan.personName}
          </h3>

          {[
            [
              "Principal",
              formatSettlementMoney(
                settlementLoan.financials.principal
              ),
            ],
            [
              "Scheduled Repayment",
              formatSettlementMoney(
                settlementLoan.financials.scheduledRepayment
              ),
            ],
            [
              "EMIs Paid",
              `${settlementLoan.financials.completedEmis} / ${settlementLoan.financials.duration}`,
            ],
            [
              "EMI Amount Received",
              formatSettlementMoney(
                settlementLoan.financials.emiPaidAmount
              ),
            ],
            [
              "Penalty Received",
              formatSettlementMoney(
                settlementLoan.financials.penaltyPaidAmount
              ),
            ],
            [
              "Outstanding Balance",
              formatSettlementMoney(
                settlementLoan.financials.outstandingAmount
              ),
            ],
          ].map(([label, value]) => (
            <div
              key={label}
              style={{
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 10,
                fontSize: 14,
              }}
            >
              <span style={{ color: "#64748b" }}>
                {label}
              </span>
              <b>{value}</b>
            </div>
          ))}
        </div>

        <label
          htmlFor="settlement-amount"
          style={{
            display: "block",
            fontWeight: 700,
            marginBottom: 8,
          }}
        >
          Settlement Amount (₹)
        </label>

        <input
          id="settlement-amount"
          type="number"
          inputMode="decimal"
          min="0"
          max={
            settlementLoan.financials.outstandingAmount
          }
          step="0.01"
          value={settlementAmount}
          disabled={
            settlementReview || settlementSubmitting
          }
          onChange={(e) =>
            setSettlementAmount(e.target.value)
          }
          style={{
            width: "100%",
            padding: 14,
            fontSize: 18,
            fontWeight: 700,
            border: settlementError
              ? "1px solid #dc2626"
              : "1px solid #cbd5e1",
            borderRadius: 12,
            boxSizing: "border-box",
          }}
        />

        <p
          style={{
            fontSize: 12,
            color: "#64748b",
            marginTop: 6,
          }}
        >
          Allowed: ₹0 to{" "}
          {formatSettlementMoney(
            settlementLoan.financials.outstandingAmount
          )}
        </p>

        {settlementError && (
          <p
            role="alert"
            style={{
              color: "#dc2626",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {settlementError}
          </p>
        )}

        {settlementPreview && (
          <div
            style={{
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              borderRadius: 14,
              padding: 16,
              marginBottom: 16,
            }}
          >
            {[
              [
                "Settlement Amount",
                formatSettlementMoney(
                  settlementPreview.amount
                ),
                "#15803d",
              ],
              [
                "Waived Amount",
                formatSettlementMoney(
                  settlementPreview.waivedAmount
                ),
                "#d97706",
              ],
              [
                "Total Actual Repayment",
                formatSettlementMoney(
                  settlementPreview.actualRepayment
                ),
                "#334155",
              ],
              [
                "Total Received (Including Penalty)",
                formatSettlementMoney(
                  settlementPreview.actualReceived
                ),
                "#15803d",
              ],
              [
                "Final Profit / Loss",
                formatSettlementMoney(
                  settlementPreview.finalProfitLoss
                ),
                settlementPreview.finalProfitLoss >= 0
                  ? "#15803d"
                  : "#dc2626",
              ],
              [
                "EMIs Cancelled",
                settlementPreview.cancelledEmis,
                "#d97706",
              ],
              [
                "Remaining Balance",
                formatSettlementMoney(0),
                "#15803d",
              ],
            ].map(([label, value, color]) => (
              <div
                key={label}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                  marginBottom: 12,
                  fontSize: 14,
                }}
              >
                <span style={{ color: "#475569" }}>
                  {label}
                </span>

                <b style={{ color }}>
                  {value}
                </b>
              </div>
            ))}
          </div>
        )}

        <label
          htmlFor="settlement-reason"
          style={{
            display: "block",
            fontWeight: 700,
            marginBottom: 8,
          }}
        >
          Reason (Optional)
        </label>

        <textarea
          id="settlement-reason"
          rows={3}
          maxLength={500}
          value={settlementReason}
          disabled={
            settlementReview || settlementSubmitting
          }
          placeholder="Enter settlement reason..."
          onChange={(e) =>
            setSettlementReason(e.target.value)
          }
          style={{
            width: "100%",
            padding: 12,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            boxSizing: "border-box",
            resize: "vertical",
            fontFamily: "inherit",
          }}
        />

        <div
          style={{
            textAlign: "right",
            fontSize: 12,
            color: "#64748b",
            marginBottom: 16,
          }}
        >
          {settlementReason.length}/500
        </div>

        <div
          style={{
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 12,
            padding: 14,
            color: "#92400e",
            fontSize: 13,
            lineHeight: 1.7,
          }}
        >
          <b>Important</b>

          <div>
            Closing this loan will cancel all remaining
            EMIs and prevent further EMI payments.
            Previous payment history will be preserved.
            The waived amount will not be recorded as
            money received.
          </div>
        </div>
      </DialogContent>

      <DialogActions
        sx={{
          padding: "16px",
          gap: 1,
          flexDirection: {
            xs: "column-reverse",
            sm: "row",
          },
          "& > :not(style) ~ :not(style)": {
            marginLeft: 0,
          },
        }}
      >
        <Button
          fullWidth
          variant="outlined"
          disabled={settlementSubmitting}
          onClick={() => {
            if (settlementReview) {
              setSettlementReview(false);
            } else {
              setSettlementLoan(null);
            }
          }}
          sx={{
            borderRadius: "12px",
            textTransform: "none",
            padding: "12px",
          }}
        >
          {settlementReview ? "Back" : "Cancel"}
        </Button>

        <Button
          fullWidth
          variant="contained"
          disabled={
  !settlementPreview ||
  settlementSubmitting ||
  paymentSubmitting
}
onClick={() => {
  if (settlementReview) {
    confirmLoanSettlement();
  } else {
    setSettlementReview(true);
  }
}}
          sx={{
            borderRadius: "12px",
            background: "#dc2626",
            textTransform: "none",
            fontWeight: 700,
            padding: "12px",
            "&:hover": {
              background: "#b91c1c",
            },
          }}
        >
          {settlementSubmitting
  ? "Closing Loan..."
  : settlementReview
    ? "Confirm & Close Loan"
    : "Review & Close Loan"}
        </Button>
      </DialogActions>
    </>
  )}
</Dialog>
      {/* EMI PAYMENT CONFIRMATION */}
<Dialog
  open={Boolean(paymentConfirmation)}
  onClose={() => {
    if (!paymentSubmitting && !mutationRef.current) {
      setPaymentConfirmation(null);
    }
  }}
  fullWidth
  maxWidth="xs"
  aria-labelledby="emi-confirm-title"
  slotProps={{
  paper: {
    sx: {
      borderRadius: "20px",
      margin: { xs: "12px", sm: "24px" },
      width: { xs: "calc(100% - 24px)", sm: "100%" },
      overflow: "hidden",
    },
  },
}}
>
  {paymentConfirmation && (
    <>
      <DialogTitle
        id="emi-confirm-title"
        sx={{
          background: "linear-gradient(135deg,#5E35B1,#7E57C2)",
          color: "#fff",
          textAlign: "center",
          fontWeight: 800,
          fontSize: { xs: 20, sm: 24 },
          padding: "22px 16px",
        }}
      >
        Confirm Loan Payment
      </DialogTitle>

      <DialogContent
        sx={{
          padding: { xs: "16px", sm: "24px" },
          overflowY: "auto",
        }}
      >
        {/* BORROWER DETAILS */}
        <div
          style={{
            background: "#f5f3ff",
            borderRadius: 14,
            padding: 16,
            marginTop: 16,
            marginBottom: 16,
            overflowWrap: "anywhere",
          }}
        >
          <div style={{ color: "#64748b", fontSize: 13 }}>
            Loan Profile
          </div>

          <h3 style={{ margin: "6px 0", color: "#4527A0" }}>
            {paymentConfirmation.personName}
          </h3>

          <div style={{ color: "#64748b", fontSize: 13 }}>
            {paymentConfirmation.type === "incoming"
              ? "Incoming Loan"
              : "Outgoing Loan"}
          </div>
        </div>

        {/* SELECTED EMIS */}
        <div
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: 14,
            padding: 14,
            marginBottom: 16,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              fontWeight: "bold",
              color: "#334155",
              marginBottom: 12,
            }}
          >
            <span>Selected EMIs</span>

            <span style={{ color: "#5E35B1" }}>
              {paymentConfirmation.emiCount} EMI(s)
            </span>
          </div>

          {paymentConfirmation.selectedEmis.map((emi) => (
            <div
              key={emi.emiNumber}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                background: "#f8fafc",
                padding: 12,
                borderRadius: 10,
                marginBottom: 8,
              }}
            >
              <div>
                <b style={{ color: "#334155" }}>
                  EMI #{emi.emiNumber}
                </b>

                {emi.penalty > 0 && (
                  <div
                    style={{
                      fontSize: 12,
                      color: "#dc2626",
                      marginTop: 4,
                    }}
                  >
                    Penalty: {formatCurrency(emi.penalty)}
                  </div>
                )}
              </div>

              <b style={{ color: "#15803d" }}>
                {formatCurrency(emi.total)}
              </b>
            </div>
          ))}
        </div>

        {/* PAYMENT SUMMARY */}
        <div
          style={{
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            borderRadius: 14,
            padding: 16,
            marginBottom: 16,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 10,
              color: "#475569",
            }}
          >
            <span>EMI Subtotal</span>

            <b>
              {formatCurrency(paymentConfirmation.emiSubtotal)}
            </b>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 12,
              color: "#475569",
            }}
          >
            <span>Total Penalty</span>

            <b>
              {formatCurrency(paymentConfirmation.totalPenalty)}
            </b>
          </div>

          <div
            style={{
              borderTop: "1px solid #bbf7d0",
              paddingTop: 12,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <b style={{ color: "#166534" }}>
              Total Payment
            </b>

            <strong
              style={{
                fontSize: 24,
                color: "#15803d",
                overflowWrap: "anywhere",
              }}
            >
              {formatCurrency(paymentConfirmation.totalAmount)}
            </strong>
          </div>
        </div>

        {/* CONFIRMATION NOTE */}
        <div
          style={{
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 12,
            padding: 14,
            color: "#92400e",
            fontSize: 13,
            lineHeight: 1.7,
          }}
        >
          <b>Payment Note</b>

          <div style={{ marginTop: 5 }}>
            You are about to mark{" "}
            <b>
              {paymentConfirmation.selectedEmis
                .map((emi) => `EMI #${emi.emiNumber}`)
                .join(", ")}
            </b>{" "}
            as paid.
          </div>

          <div style={{ marginTop: 6 }}>
            Remaining EMIs after payment:{" "}
            <b>
              {paymentConfirmation.remainingAfterPayment}
            </b>
          </div>

          Please verify the details before confirming.
        </div>
      </DialogContent>

      {/* ACTION BUTTONS */}
      <DialogActions
        sx={{
          padding: { xs: "12px 16px 20px", sm: "16px 24px 24px" },
          gap: 1,
          flexDirection: { xs: "column-reverse", sm: "row" },
          "& > :not(style) ~ :not(style)": {
            marginLeft: 0,
          },
        }}
      >
        <Button
          fullWidth
          variant="outlined"
          disabled={paymentSubmitting}
          onClick={() => setPaymentConfirmation(null)}
          sx={{
            borderRadius: "12px",
            padding: "12px",
            color: "#475569",
            borderColor: "#cbd5e1",
            textTransform: "none",
            fontWeight: 700,
          }}
        >
          Cancel
        </Button>

        <Button
          fullWidth
          variant="contained"
          disabled={paymentSubmitting}
          onClick={async () => {
            if (
              mutationRef.current ||
              paymentSubmitting ||
              !paymentConfirmation ||
              !isCurrentSession(sessionToken, sessionId)
            ) {
              return;
            }

            const loanId = paymentConfirmation.loanId;

            const currentLoan = loans.find(
              (loan) => loan._id === loanId
            );

            if (
              !currentLoan ||
              currentLoan.status === "paid" ||
              Number(currentLoan.completed_emi || 0) !==
                paymentConfirmation.completedEmi ||
              Number(currentLoan.remaining_emi || 0) !==
                paymentConfirmation.remainingEmi ||
              Number(currentLoan.emi_amount || 0) !==
                paymentConfirmation.emiAmount ||
              Number(emiCounts[loanId] ?? 1) !==
                paymentConfirmation.emiCount ||
              Number(emiPenalties[loanId] || 0) !==
                paymentConfirmation.penaltyAmount
            ) {
              setPaymentConfirmation(null);
              alert("Payment details changed. Please review again.");
              return;
            }

            setPaymentSubmitting(true);

            try {
              await payLoanEmi(loanId, paymentConfirmation);
            } finally {
              setPaymentSubmitting(false);
              setPaymentConfirmation(null);
            }
          }}
          sx={{
            borderRadius: "12px",
            padding: "12px",
            background: "#15803d",
            textTransform: "none",
            fontWeight: 700,
            "&:hover": {
              background: "#166534",
            },
          }}
        >
          {paymentSubmitting
            ? "Processing..."
            : "Confirm Payment"}
        </Button>
      </DialogActions>
    </>
  )}
</Dialog>
    </div>
  );
}

export default LoanProfile;
