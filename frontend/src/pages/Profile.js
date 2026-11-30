import React, {
  useEffect,
  useState,
  useCallback,
  useRef,
  useLayoutEffect,
} from "react";
import { useParams, useNavigate } from "react-router-dom";
import API from "../services/api";
import "../styles/individualProfile.css";
import NormalProfile from "./NormalProfile";
import RotationProfile from "./RotationProfile";
import { formatCurrency } from "../utils/format";
import LoanProfile from "./LoanProfile";
import LoanPaymentSuccess from "../components/LoanPaymentSuccess";
import { getLoanSummary } from "../utils/loanSummary";
import LoanFinancialSummary from "../components/LoanFinancialSummary";
import LoanSettlementSuccess from "../components/LoanSettlementSuccess";
import { getLoanFinancials } from "../utils/loanFinancials";
import {
  getToken,
  getSessionId,
  isCurrentSession,
} from "../utils/session";

function MobileProfileSection({ title, summary, children }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = React.useId();
  return (
    <div className="ip-mobile-section">
      <button type="button" className="ip-section-toggle"
        aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded((previous) => !previous)}>
        <span><strong>{title}</strong><small>{summary}</small></span>
        <span aria-hidden="true">{expanded ? "▲" : "▼"}</span>
      </button>
      <div id={contentId} className={`ip-section-content ${expanded ? "ip-open" : ""}`}>
        {children}
      </div>
    </div>
  );
}

function Profile() {
  const { name } = useParams();
  const navigate = useNavigate();

  const [profileResult, setProfileResult] = useState(null);

const requestRef = useRef(null);
const activeProfileRef = useRef(null);

const profileIdentity = React.useMemo(
  () => ({ name }),
  [name]
);

useLayoutEffect(() => {
  activeProfileRef.current = profileIdentity;

  return () => {
    activeProfileRef.current = null;
    requestRef.current?.abort();
  };
}, [profileIdentity]);
  const [profileFilter, setProfileFilter] = useState("all");
  const [filter, setFilter] = useState("pending");

  const [rotationFilter, setRotationFilter] = useState("pending");

  const [loanFilter, setLoanFilter] = useState("pending");
  const [sessionToken] = useState(getToken);
const [sessionId] = useState(getSessionId);

const [loanPaymentResult, setLoanPaymentResult] = useState(null);
const [loanSettlementResult, setLoanSettlementResult] = useState(null);

const handleLoanSettlementSuccess = (loan) => {
  if (
    activeProfileRef.current !== profileIdentity ||
    !isCurrentSession(sessionToken, sessionId) ||
    !loan
  ) {
    return;
  }

  setLoanSettlementResult({
    name,
    sessionId,
    loan,
  });
};

const handleLoanPaymentSuccess = (loan) => {
  if (
    activeProfileRef.current !== profileIdentity ||
    !isCurrentSession(sessionToken, sessionId) ||
    !loan
  ) {
    return;
  }

  setLoanPaymentResult({
    person_name: loan.person_name,
    completed_emi: loan.completed_emi,
    remaining_emi: loan.remaining_emi,
    loan_duration: loan.loan_duration,
    emi_amount: loan.emi_amount,
  });
};

  const fetchData = useCallback(async () => {
  if (
    activeProfileRef.current !== profileIdentity ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  requestRef.current?.abort();

  const controller = new AbortController();
  requestRef.current = controller;

  const isValidRequest = () =>
    activeProfileRef.current === profileIdentity &&
    !controller.signal.aborted &&
    requestRef.current === controller &&
    isCurrentSession(sessionToken, sessionId);

  try {
    const res = await API.get(
      `/person/${encodeURIComponent(name)}`,
      { signal: controller.signal }
    );

    if (!isValidRequest()) {
      return;
    }

    if (!Array.isArray(res.data.transactions)) {
      throw new Error("Invalid profile response.");
    }

    setProfileResult({
      name,
      sessionId,
      data: res.data.transactions,
      error: "",
    });
  } catch {
    if (!isValidRequest()) {
      return;
    }

    setProfileResult({
      name,
      sessionId,
      data: [],
      error: "Unable to load profile. Please try again.",
    });
  }
}, [name, sessionToken, sessionId, profileIdentity]);

useEffect(() => {
  setProfileResult(null);
setLoanPaymentResult(null);
setLoanSettlementResult(null);

  fetchData();

  return () => {
    requestRef.current?.abort();
  };
}, [fetchData]);

const currentProfile =
  isCurrentSession(sessionToken, sessionId) &&
  profileResult?.name === name &&
  profileResult?.sessionId === sessionId
    ? profileResult
    : null;

const data = currentProfile?.data || [];

  const normalData = data.filter((tx) => tx.transaction_type === "normal");

  const rotationData = data.filter((tx) => tx.transaction_type === "rotation");

  const loanData = data.filter((tx) => tx.transaction_type === "loan");

  const filteredNormalData =
    profileFilter === "all" || profileFilter === "normal" ? normalData : [];

  const filteredRotationData =
    profileFilter === "all" || profileFilter === "rotation" ? rotationData : [];

  const filteredLoanData =
    profileFilter === "all" || profileFilter === "loan" ? loanData : [];

  let incoming = 0;
let outgoing = 0;
let financialSummaryComplete = true;

let loanSummary = null;

try {
  loanSummary = getLoanSummary(loanData);
} catch {
  loanSummary = null;
}

financialSummaryComplete = loanSummary?.isComplete === true;

const totalLoanBalance = loanSummary?.outstandingAmount ?? 0;
const totalLoanEmisPaid = loanSummary?.completedEmis ?? 0;
const totalPendingEmis = loanSummary?.remainingEmis ?? 0;
const totalLoanPenalty = loanSummary?.penaltyPaidAmount ?? 0;

let totalLateEmis = 0;

if (financialSummaryComplete) {
  loanData.forEach((tx) => {
    tx.emi_history?.forEach((emi) => {
      if (emi.status === "late") {
        totalLateEmis++;
      }

    });
  });
}
  const today = new Date();

  today.setHours(0, 0, 0, 0);

  const finalFilteredNormalData = filteredNormalData.filter((tx) => {
    const dueDate = new Date(tx.due_date);

    dueDate.setHours(0, 0, 0, 0);

    const paid = tx.paid_amount || 0;

    const isPartial = paid > 0 && paid < tx.principal_amount;

    const isDue =
      (tx.status !== "paid" && dueDate < today) ||
      (tx.status === "paid" &&
        tx.paid_date &&
        new Date(tx.paid_date) > dueDate);

    if (filter === "pending") {
      return tx.status !== "paid";
    }

    if (filter === "paid") {
      return tx.status === "paid";
    }

    if (filter === "partial") {
      return isPartial;
    }

    if (filter === "due") {
      return isDue;
    }

    return true;
  });

  const finalFilteredRotationData = filteredRotationData.filter((tx) => {
    const dueDate = new Date(tx.final_due_date || tx.due_date);

    dueDate.setHours(0, 0, 0, 0);

    const today = new Date();

    today.setHours(0, 0, 0, 0);

    const isExtended = tx.extensions?.length > 0;

    const paidLate =
      tx.status === "paid" && tx.paid_date && new Date(tx.paid_date) > dueDate;

    const overdue = tx.status !== "paid" && dueDate < today;

    if (rotationFilter === "pending") {
      return tx.status !== "paid";
    }

    if (rotationFilter === "paid") {
      return tx.status === "paid";
    }

    if (rotationFilter === "extended") {
      return isExtended;
    }

    if (rotationFilter === "due") {
      return overdue || paidLate;
    }

    return true;
  });

  const finalFilteredLoanData = filteredLoanData.filter((tx) => {
  const isSettled = Boolean(tx.loan_settlement);
  const isClosed = tx.status === "paid" || isSettled;

  const dueDate = new Date(tx.due_date);
  dueDate.setHours(0, 0, 0, 0);

  const overdue =
    !isClosed &&
    tx.remaining_emi > 0 &&
    dueDate < today;

  const partial =
    !isClosed &&
    tx.completed_emi > 0 &&
    tx.remaining_emi > 0;

  if (loanFilter === "pending") {
    return !isClosed;
  }

  if (loanFilter === "paid") {
    return isClosed && !isSettled;
  }

  if (loanFilter === "settled") {
    return isSettled;
  }

  if (loanFilter === "partial") {
    return partial;
  }

  if (loanFilter === "due") {
    return overdue;
  }

  return true;
});


  const globalRiskScore =
  !financialSummaryComplete || totalLoanEmisPaid === 0
    ? null
    : Math.max(
        0,
        Math.min(
          100,
          Math.round(
            ((totalLoanEmisPaid - totalLateEmis) /
              totalLoanEmisPaid) * 100
          )
        )
      );

  const activities = [];

  data.forEach((tx) => {
    // ================= PAID LATE =================
    const timelineAmount =
      tx.transaction_type === "loan"
        ? tx.emi_amount
        : tx.transaction_type === "rotation"
          ? Number(tx.final_total || 0)
          : tx.principal_amount;

    if (
  tx.status === "paid" &&
  tx.paid_date &&
  tx.transaction_type !== "loan" &&
  !(tx.transaction_type === "normal" && tx.installments?.length > 0)
) {
      const paidDate = new Date(tx.paid_date);

      const latestDueDate =
        tx.transaction_type === "rotation"
          ? tx.final_extensions?.length > 0
            ? tx.final_extensions[tx.final_extensions.length - 1].new_due_date
            : tx.final_due_date || tx.due_date
          : tx.final_due_date || tx.due_date;

      const dueDate = new Date(latestDueDate);

      paidDate.setHours(0, 0, 0, 0);

      dueDate.setHours(0, 0, 0, 0);

      const diffDays = Math.ceil((paidDate - dueDate) / (1000 * 60 * 60 * 24));

      // LATE
      if (diffDays > 0) {
        activities.push({
          type: "paid_late",

          title: `${tx.transaction_type.toUpperCase()} Paid Late`,

          amount: timelineAmount,

          date: tx.paid_date,

          lateDays: diffDays,

          color: "#ef4444",
        });
      }

      // ON TIME
      else if (diffDays === 0) {
        activities.push({
          type: "paid_ontime",

          title: `${tx.transaction_type.toUpperCase()} Paid`,

          amount: timelineAmount,

          date: tx.paid_date,

          color: "#16a34a",
        });
      }

      // EARLY
      else {
        activities.push({
          type: "paid_early",

          title: `${tx.transaction_type.toUpperCase()} Early Paid`,

          amount:
            tx.transaction_type === "loan"
              ? tx.emi_amount
              : tx.principal_amount,

          date: tx.paid_date,

          color: "#2563eb",
        });
      }
    }
    // ================= NORMAL =================

    if (tx.transaction_type === "normal") {
      const paid = tx.paid_amount || 0;
      const remaining = tx.principal_amount - paid;

      // ACTIVE MONEY
      if (tx.status !== "paid") {
        if (tx.type === "incoming") {
          incoming += remaining;
        } else {
          outgoing += remaining;
        }
      }

      return;
    }
    // ================= LOAN =================

if (tx.transaction_type === "loan") {
  try {
    const financials = getLoanFinancials(tx);

    incoming += financials.outstandingAmount;
  } catch {
    financialSummaryComplete = false;
  }

  return;
}

    // ================= ROTATION =================

    let totalInterest = Number(tx.base_interest || 0);

    tx.extensions?.forEach((ext) => {
      if (ext.interest_paid) {
        totalInterest = Number(ext.extra_interest || 0);
      } else {
        totalInterest += Number(ext.extra_interest || 0);
      }
    });

    const total = Number(tx.principal_amount || 0) + Number(totalInterest || 0);

    // ACTIVE
    if (tx.status !== "paid") {
      if (tx.type === "incoming") {
        incoming += total;
      } else {
        outgoing += total;
      }
    }
  });

  const activeTransactions = data.filter((tx) => tx.status !== "paid").length;

  // ================= EXTENSIONS =================

  const totalExtensions = rotationData.reduce(
    (sum, tx) => sum + (tx.extensions?.length || 0),
    0,
  );

  // ================= PAID TRANSACTIONS =================

  const paidTransactions = data.filter((tx) => tx.status === "paid").length;

  // ================= LATE PAYMENTS =================

  const todayDate = new Date();

  todayDate.setHours(0, 0, 0, 0);
  const overdueCount = data.filter((tx) => {
    // ONLY ACTIVE
    if (tx.status === "paid") {
      return false;
    }

    // ================= LOAN =================

    if (tx.transaction_type === "loan") {
      if (tx.remaining_emi <= 0) {
        return false;
      }

      const nextEmiDate = new Date(tx.due_date);

      nextEmiDate.setHours(0, 0, 0, 0);

      return nextEmiDate < todayDate;
    }

    // ================= NORMAL / ROTATION =================

    const dueDate = new Date(tx.due_date);

    dueDate.setHours(0, 0, 0, 0);

    return dueDate < todayDate;
  }).length;

  data.forEach((tx) => {
    // ================= LOAN EMI HISTORY =================

if (tx.transaction_type === "loan") {
  tx.emi_history?.forEach((emi) => {
    activities.push({
      penalty: emi.penalty_amount || 0,

      type: "loan_emi",

      title:
        emi.status === "late"
          ? `Loan EMI #${emi.month_number} Late Paid (${emi.late_days || 0} days)`
          : emi.status === "advance"
            ? `Loan EMI #${emi.month_number} Advance Paid`
            : `Loan EMI #${emi.month_number} Paid`,

      amount: emi.amount,

      date: emi.paid_date,

      color:
        emi.status === "late"
          ? "#dc2626"
          : emi.status === "advance"
            ? "#16a34a"
            : "#2563eb",

      emiStatus: emi.status,
    });
  });

  // ================= LOAN SETTLEMENT =================

  if (tx.loan_settlement) {
    try {
      const financials = getLoanFinancials(tx);

      activities.push({
        type: "loan_settled",
        title: `${tx.person_name} Loan Settled`,
        amount: financials.settlementAmount,
        waivedAmount: financials.waivedAmount,
        cancelledEmis: financials.cancelledEmis,
        date: financials.settlementDate,
        color: "#7c3aed",
      });
    } catch {
      financialSummaryComplete = false;
    }
  }
}

    // ================= ROTATION EXTENSIONS =================

    if (tx.transaction_type === "rotation" && tx.extensions?.length > 0) {
      tx.extensions.forEach((ext) => {
        activities.push({
          type: "rotation_extend",

          title: `Rotation Extended`,

          amount: ext.extra_interest,

          date: ext.date,

          color: "#ff9800",
        });
      });
    }

    // ================= NORMAL INSTALLMENTS =================

    if (tx.transaction_type === "normal") {
      // INSTALLMENTS
      if (tx.installments?.length > 0) {
        tx.installments.forEach((inst) => {
          if (!inst.amount || Number(inst.amount) <= 0) {
            return;
          }

          activities.push({
            type: "normal_payment",

            title:
              Number(inst.amount) >= Number(tx.principal_amount)
                ? "Normal Fully Paid"
                : `Installment Paid (Total: ₹${tx.principal_amount.toLocaleString("en-IN")})`,

            amount: inst.amount,

            date: inst.date,

            color: "#4CAF50",
          });
        });
      }

      // FULL PAYMENT
      if (
        tx.status === "paid" &&
        tx.paid_date &&
        (!tx.installments || tx.installments.length === 0)
      ) {
        activities.push({
          type: "normal_payment",

          title: (() => {
            const paidDate = new Date(tx.paid_date);

            const latestDueDate = tx.final_due_date || tx.due_date;

            const dueDate = new Date(latestDueDate);

            paidDate.setHours(0, 0, 0, 0);

            dueDate.setHours(0, 0, 0, 0);

            const diff = Math.ceil(
              (paidDate - dueDate) / (1000 * 60 * 60 * 24),
            );

            // EARLY
            if (diff < 0) {
              return `Normal Full Payment Early Paid`;
            }

            // LATE
            if (diff > 0) {
              return `Normal Full Payment Late Paid (${diff} day${diff > 1 ? "s" : ""})`;
            }

            // ON TIME
            return `Normal Full Payment Paid`;
          })(),

          amount: tx.principal_amount,

          date: tx.paid_date,

          color: "#16a34a",
        });
      }
    }
  });

  // SORT LATEST FIRST

  activities.sort((a, b) => new Date(b.date) - new Date(a.date));
  const alerts = [];
  data.forEach((tx) => {
    // ================= ACTIVE OVERDUE =================

    if (tx.status !== "paid") {
      const dueDate = new Date(tx.due_date);

      dueDate.setHours(0, 0, 0, 0);

      if (dueDate < todayDate) {
        const lateDays = Math.ceil(
          (todayDate - dueDate) / (1000 * 60 * 60 * 24),
        );

        alerts.push({
          type: "overdue",

          title: `${tx.transaction_type.toUpperCase()} overdue`,

          days: lateDays,

          color: "#ef4444",
        });
      }
    }

    // ================= TOO MANY EXTENSIONS =================

    if (tx.transaction_type === "rotation" && tx.extensions?.length >= 3) {
      alerts.push({
        type: "extensions",

        title: "Multiple extensions used",

        days: tx.extensions.length,

        color: "#f59e0b",
      });
    }

    // ================= MANY LATE PAYMENTS =================

    let lateCount = 0;

    // NORMAL

    if (tx.transaction_type === "normal") {
      tx.installments?.forEach((inst) => {
        if (new Date(inst.date) > new Date(tx.due_date)) {
          lateCount++;
        }
      });
    }

    // LOAN

if (tx.transaction_type === "loan") {
  tx.emi_history?.forEach((emi) => {
    if (emi.status === "late") {
      lateCount++;
    }
  });
}

    if (lateCount >= 3) {
      alerts.push({
        type: "late_history",

        title: "Frequent late payments",

        days: lateCount,

        color: "#dc2626",
      });
    }
  });

  if (!isCurrentSession(sessionToken, sessionId)) {
  return null;
}

if (!currentProfile || currentProfile.error) {
  return (
    <div style={{ padding: 25, textAlign: "center" }}>

      <LoanSettlementSuccess
        loan={
          loanSettlementResult?.name === name &&
          loanSettlementResult?.sessionId === sessionId
            ? loanSettlementResult.loan
            : null
        }
        onClose={() => setLoanSettlementResult(null)}
      />

      <p role={currentProfile?.error ? "alert" : "status"}>
        {currentProfile?.error || "Loading profile..."}
      </p>

      {currentProfile?.error && (
        <button onClick={fetchData}>
          Retry
        </button>
      )}
    </div>
  );
}

return (
  <div className="ip-page" style={{ padding: 20, background: "#f8fafc" }}>
    <LoanPaymentSuccess
      open={Boolean(loanPaymentResult)}
      selectedLoan={loanPaymentResult}
      onClose={() => setLoanPaymentResult(null)}
    />

    <LoanSettlementSuccess
      loan={
        loanSettlementResult?.name === name &&
        loanSettlementResult?.sessionId === sessionId
          ? loanSettlementResult.loan
          : null
      }
      onClose={() => setLoanSettlementResult(null)}
    />

    <button
      className="ip-back"
      onClick={() => navigate("/")}
        style={{
          marginBottom: 15,
          padding: "8px 14px",
          borderRadius: 8,
          border: "none",
          background: "#006b75",
          color: "white",
          cursor: "pointer",
          fontWeight: "bold",
        }}
      >
        ⬅ Dashboard
      </button>

      {/* <h1>{name}'s Profile</h1> */}
      <div className="ip-overview"
        style={{
          background: "#ffffff",
          borderRadius: 34,
          padding: 16,
          marginBottom: 35,
          boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
        }}
      >
        {/* PROFILE FILTER */}

        <div className="ip-tabs"
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 28,
          }}
        >
          {[
            {
              key: "all",
              label: "📋 All",
            },
            {
              key: "normal",
              label: "💵 Normal",
            },
            {
              key: "rotation",
              label: "🔄 Rotation",
            },
            {
              key: "loan",
              label: "💳 Loans",
            },
          ].map((item) => (
            <button
              key={item.key}
              onClick={() => setProfileFilter(item.key)}
              style={{
                border: "none",
                padding: "12px 18px",
                borderRadius: 14,
                cursor: "pointer",
                fontWeight: "bold",
                fontSize: 14,

                background: profileFilter === item.key ? "#006b75" : "white",

                color: profileFilter === item.key ? "white" : "#0f172a",

                boxShadow: "0 4px 12px rgba(0,0,0,0.06)",

                transition: "0.2s",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* PROFILE HERO */}
        <div className="ip-hero"
          style={{
            background: "#1e293b",
            borderRadius: 28,
            padding: "30px",
            marginBottom: 20,
            color: "white",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 20,
            boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 20,
            }}
          >
            <div
              style={{
                width: 85,
                height: 85,
                borderRadius: "50%",
                background: "#006b75",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                fontSize: 34,
                fontWeight: "bold",
                boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
              }}
            >
              {name.charAt(0).toUpperCase()}
            </div>

            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: 34,
                }}
              >
                {name}
              </h1>

              <p
                style={{
                  marginTop: 8,
                  color: "#cbd5e1",
                  fontSize: 15,
                }}
              >
                Transaction analytics, payments and loan tracking
              </p>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              gap: 14,
              flexWrap: "wrap",
            }}
          >
            <div
              style={{
                background: "rgba(255,255,255,0.08)",
                padding: "14px 18px",
                borderRadius: 16,
                minWidth: 120,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#cbd5e1",
                  fontSize: 13,
                }}
              >
                Total Transactions
              </p>

              <h2
                style={{
                  margin: "8px 0 0",
                }}
              >
                {data.length}
              </h2>
            </div>

            <div
              style={{
                background: "rgba(255,255,255,0.08)",
                padding: "14px 18px",
                borderRadius: 16,
                minWidth: 120,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#cbd5e1",
                  fontSize: 13,
                }}
              >
                Loans
              </p>

              <h2
                style={{
                  margin: "8px 0 0",
                }}
              >
                {loanData.length}
              </h2>
            </div>
          </div>
        </div>

        {/* INCOMING / OUTGOING */}
        <div className="ip-balances"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px,1fr))",
            gap: 18,
          }}
        >
          {/* INCOMING */}
          <div className="ip-incoming"
            style={{
              background: "#f0fdf4",
              color: "#166534",
              padding: 22,
              borderRadius: 24,
              boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                position: "absolute",
                right: -20,
                top: -20,
                width: 110,
                height: 110,
                borderRadius: "50%",
                background: "rgba(255,255,255,0.08)",
              }}
            />

            <p
              style={{
                margin: 0,
                fontSize: 14,
                opacity: 0.9,
              }}
            >
              <span className="ip-money-icon" aria-hidden="true">↓</span>
              Total Incoming
            </p>

            <h1
              style={{
                marginTop: 14,
                marginBottom: 0,
                fontSize: 30,
              }}
            >
              {formatCurrency(incoming)}
            </h1>
          </div>

          {/* OUTGOING */}
          <div className="ip-outgoing"
            style={{
              background: "#fef2f2",
              color: "#991b1b",
              padding: 22,
              borderRadius: 24,
              boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                position: "absolute",
                right: -20,
                top: -20,
                width: 110,
                height: 110,
                borderRadius: "50%",
                background: "rgba(255,255,255,0.08)",
              }}
            />

            <p
              style={{
                margin: 0,
                fontSize: 14,
                opacity: 0.9,
              }}
            >
              <span className="ip-money-icon" aria-hidden="true">↑</span>
              Total Outgoing
            </p>

            <h1
              style={{
                marginTop: 14,
                marginBottom: 0,
                fontSize: 30,
              }}
            >
              {formatCurrency(outgoing)}
            </h1>
          </div>
        </div>
      </div>

      <label className="ip-mobile-filter">
        <span>Transaction type</span>
        <select value={profileFilter} onChange={(event) => setProfileFilter(event.target.value)}>
          <option value="all">All</option>
          <option value="normal">Normal</option>
          <option value="rotation">Rotation</option>
          <option value="loan">Loans</option>
        </select>
      </label>

      {/* ================= ALERTS ================= */}

      {alerts.length > 0 && (
        <MobileProfileSection key={`${sessionId}:${name}:Financial Alerts`} title="Financial Alerts" summary={`${alerts.length} alerts`}>
        <div className="ip-alerts"
          style={{
            marginBottom: 40,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 18,
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <h2
              style={{
                margin: 0,
                color: "#b91c1c",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              ⚠ Financial Alerts
            </h2>

            <div
              style={{
                background: "#fee2e2",
                color: "#b91c1c",
                padding: "8px 14px",
                borderRadius: 12,
                fontWeight: "bold",
                fontSize: 14,
              }}
            >
              {alerts.length} Alerts
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px,1fr))",
              gap: 18,
            }}
          >
            {alerts.map((alert, index) => (
              <div
                key={index}
                style={{
                  background: "#ffffff",
                  borderRadius: 22,
                  padding: 22,
                  borderLeft: `6px solid ${alert.color}`,
                  boxShadow: "0 8px 24px rgba(0,0,0,0.06)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <div>
                    <h3
                      style={{
                        margin: 0,
                        color: alert.color,
                        marginBottom: 10,
                      }}
                    >
                      {alert.type === "overdue"
                        ? "🚨"
                        : alert.type === "extensions"
                          ? "🔁"
                          : "⚠️"}{" "}
                      {alert.title}
                    </h3>

                    <p
                      style={{
                        margin: 0,
                        color: "#64748b",
                        fontSize: 15,
                      }}
                    >
                      {alert.type === "overdue"
                        ? `Overdue by ${alert.days} days`
                        : alert.type === "extensions"
                          ? `${alert.days} extensions used`
                          : `${alert.days} late payments found`}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        </MobileProfileSection>
      )}

      {/* GLOBAL FINANCIAL ANALYTICS */}

        <MobileProfileSection key={`${sessionId}:${name}:Financial Analytics`} title="Financial Analytics" summary={"View financial overview"}>
      <div className="ip-analytics"
        style={{
          marginTop: 35,
          marginBottom: 35,
          background: "#ffffff",
          borderRadius: 30,
          padding: 28,
          boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
        }}
      >
        {/* HEADER */}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 20,
            marginBottom: 28,
          }}
        >
          <div>
            <h2
              style={{
                margin: 0,
                color: "#0f172a",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              📊 Financial Analytics
            </h2>

            <p
              style={{
                marginTop: 6,
                color: "#64748b",
                fontSize: 14,
              }}
            >
              Combined loan performance & transaction insights
            </p>
          </div>

          <button
            className="ip-analytics-button"
            onClick={() =>
  navigate(`/loan-analytics/${encodeURIComponent(name)}`)
}
            style={{
              background: "#006b75",
              color: "white",
              border: "none",
              padding: "12px 18px",
              borderRadius: 14,
              cursor: "pointer",
              fontWeight: "bold",
              boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
            }}
          >
            📈 View Loan Analytics
          </button>

          {filteredLoanData.length > 0 && (
            <div
              style={{
                padding: "10px 16px",
                borderRadius: 14,

                background:
  globalRiskScore === null
    ? "#f1f5f9"
    : globalRiskScore >= 80
      ? "#dcfce7"
      : globalRiskScore >= 50
        ? "#fef9c3"
        : "#fee2e2",

color:
  globalRiskScore === null
    ? "#64748b"
    : globalRiskScore >= 80
      ? "#16a34a"
      : globalRiskScore >= 50
        ? "#ca8a04"
        : "#dc2626",

                fontWeight: "bold",
              }}
            >
              On-Time Payment Rate:{" "}
{globalRiskScore === null
  ? "Unavailable"
  : `${globalRiskScore}%`}
            </div>
          )}
        </div>

        {/* GRID */}

        <div className="ip-metrics"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))",
            gap: 18,
          }}
        >
          {/* LOAN BALANCE */}

          {filteredLoanData.length > 0 && (
            <div
              style={{
                background: "#f8fafc",
                borderRadius: 22,
                padding: 20,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#64748b",
                  fontSize: 13,
                }}
              >
                Total Loan Balance
              </p>

              <h2
                style={{
                  marginTop: 10,
                  marginBottom: 0,
                  color: "#5E35B1",
                }}
              >
                {formatCurrency(totalLoanBalance)}
              </h2>
            </div>
          )}

          {/* EMI STATUS */}

          {filteredLoanData.length > 0 && (
            <div
              style={{
                background: "#f8fafc",
                borderRadius: 22,
                padding: 20,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#64748b",
                  fontSize: 13,
                }}
              >
                EMI Status
              </p>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: 18,
                  gap: 18,
                }}
              >
                <div>
                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: "#64748b",
                    }}
                  >
                    Pending
                  </p>

                  <h2
                    style={{
                      marginTop: 8,
                      marginBottom: 0,
                      color: "#dc2626",
                    }}
                  >
                    {totalPendingEmis}
                  </h2>
                </div>

                <div
                  style={{
                    width: 1,
                    alignSelf: "stretch",
                    background: "#e2e8f0",
                  }}
                />

                <div>
                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: "#64748b",
                    }}
                  >
                    Paid
                  </p>

                  <h2
                    style={{
                      marginTop: 8,
                      marginBottom: 0,
                      color: "#16a34a",
                    }}
                  >
                    {totalLoanEmisPaid}
                  </h2>
                </div>
              </div>
            </div>
          )}

          {/* PENALTY */}

          {filteredLoanData.length > 0 &&
  (!financialSummaryComplete || totalLoanPenalty > 0) && (
            <div
              style={{
                background: "#fef2f2",
                borderRadius: 22,
                padding: 20,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#64748b",
                  fontSize: 13,
                }}
              >
                Penalties
              </p>

              <h2
                style={{
                  marginTop: 10,
                  marginBottom: 0,
                  color: "#dc2626",
                }}
              >
                {formatCurrency(totalLoanPenalty)}
              </h2>
            </div>
          )}

          {/* LATE */}

          {filteredLoanData.length > 0 && (
            <div
              style={{
                background: "#fff7ed",
                borderRadius: 22,
                padding: 20,
              }}
            >
              <p
                style={{
                  margin: 0,
                  color: "#64748b",
                  fontSize: 13,
                }}
              >
                Late Payments
              </p>

              <h2
                style={{
                  marginTop: 10,
                  marginBottom: 0,
                  color: "#ea580c",
                }}
              >
                {totalLateEmis}
              </h2>
            </div>
          )}

          {/* ACTIVE */}

          <div
            style={{
              background: "#f8fafc",
              borderRadius: 22,
              padding: 20,
            }}
          >
            <p
              style={{
                margin: 0,
                color: "#64748b",
                fontSize: 13,
              }}
            >
              Active Transactions
            </p>

            <h2
              style={{
                marginTop: 10,
                marginBottom: 0,
                color: "#0f172a",
              }}
            >
              {activeTransactions}
            </h2>
          </div>

          {/* TOTAL */}

          <div
            style={{
              background: "#f8fafc",
              borderRadius: 22,
              padding: 20,
            }}
          >
            <p
              style={{
                margin: 0,
                color: "#64748b",
                fontSize: 13,
              }}
            >
              Total Transactions
            </p>

            <h2
              style={{
                marginTop: 10,
                marginBottom: 0,
                color: "#5E35B1",
              }}
            >
              {activeTransactions + paidTransactions + totalExtensions}
            </h2>
          </div>

          {/* OVERDUE */}

          <div
            style={{
              background: overdueCount > 0 ? "#fef2f2" : "#f0fdf4",

              borderRadius: 22,
              padding: 20,
            }}
          >
            <p
              style={{
                margin: 0,
                color: "#64748b",
                fontSize: 13,
              }}
            >
              Overdue Payments
            </p>

            <h2
              style={{
                marginTop: 10,
                marginBottom: 0,

                color: overdueCount > 0 ? "#ef4444" : "#16a34a",
              }}
            >
              {overdueCount}
            </h2>
          </div>

          {/* EXTENSIONS */}

          <div
            style={{
              background: "#fffbeb",
              borderRadius: 22,
              padding: 20,
            }}
          >
            <p
              style={{
                margin: 0,
                color: "#64748b",
                fontSize: 13,
              }}
            >
              Extensions
            </p>

            <h2
              style={{
                marginTop: 10,
                marginBottom: 0,
                color: "#f59e0b",
              }}
            >
              {totalExtensions}
            </h2>
          </div>
        </div>
      </div>

        </MobileProfileSection>
      {!financialSummaryComplete && (
  <div className="loan-financial-warning" role="alert">
    Loan financial totals require verification.
  </div>
)}

{filteredLoanData.length > 0 && (
  <LoanFinancialSummary summary={loanSummary} />
)}

      {/* NORMAL */}
      {filteredNormalData.length > 0 && (
        <MobileProfileSection key={`${sessionId}:${name}:Normal Payments`} title="Normal Payments" summary={`${filteredNormalData.length} transactions`}>
        <>
          {filteredNormalData.length > 0 && (
            <div
              style={{
                marginBottom: 30,
              }}
            >
              <div
                style={{
                  background: "white",
                  borderRadius: 28,
                  padding: 24,
                  boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: 20,
                    marginBottom: 24,
                  }}
                >
                  <div>
                    <h2
                      style={{
                        margin: 0,
                        fontSize: 30,
                        fontWeight: "800",
                        color: "#2563eb",
                      }}
                    >
                      💵 Normal Payments
                    </h2>

                    <p
                      style={{
                        marginTop: 8,
                        color: "#64748b",
                      }}
                    >
                      Installment based payments
                    </p>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                      flexWrap: "wrap",
                      justifyContent: "flex-end",
                    }}
                  >
                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      style={{
                        padding: "10px 14px",
                        borderRadius: 12,
                        border: "1px solid #dbeafe",
                        background: "#f8fafc",
                        fontWeight: "600",
                        minWidth: 140,
                      }}
                    >
                      <option value="all">All</option>

                      <option value="pending">Pending</option>

                      <option value="paid">Paid</option>

                      <option value="partial">Partial</option>

                      <option value="due">Due</option>
                    </select>

                    <div
                      style={{
                        display: "flex",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div
                        style={{
                          background: "#eff6ff",
                          color: "#2563eb",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Total: {filteredNormalData.length}
                      </div>

                      <div
                        style={{
                          background: "#f0fdf4",
                          color: "#16a34a",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Paid:{" "}
                        {
                          filteredNormalData.filter(
                            (tx) => tx.status === "paid",
                          ).length
                        }
                      </div>

                      <div
                        style={{
                          background: "#fff7ed",
                          color: "#ea580c",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Pending:{" "}
                        {
                          filteredNormalData.filter(
                            (tx) => tx.status !== "paid",
                          ).length
                        }
                      </div>

                      <div
                        style={{
                          background: "#fef2f2",
                          color: "#dc2626",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Overdue:{" "}
                        {
                          filteredNormalData.filter((tx) => {
                            const due = new Date(tx.due_date);

                            const today = new Date();

                            due.setHours(0, 0, 0, 0);
                            today.setHours(0, 0, 0, 0);

                            return tx.status !== "paid" && due < today;
                          }).length
                        }
                      </div>
                    </div>
                  </div>
                </div>

                <NormalProfile
                  data={finalFilteredNormalData}
                  refresh={fetchData}
                />
              </div>
            </div>
          )}
        </>
        </MobileProfileSection>
      )}

      {/* ROTATION */}
      {filteredRotationData.length > 0 && (
        <MobileProfileSection key={`${sessionId}:${name}:Rotation Payments`} title="Rotation Payments" summary={`${filteredRotationData.length} transactions`}>
        <>
          {filteredRotationData.length > 0 && (
            <div
              style={{
                marginBottom: 30,
              }}
            >
              <div
                style={{
                  background: "white",
                  borderRadius: 28,
                  padding: 24,
                  boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: 20,
                    marginBottom: 24,
                  }}
                >
                  <div>
                    <h2
                      style={{
                        margin: 0,
                        fontSize: 30,
                        fontWeight: "800",
                        color: "#ea580c",
                      }}
                    >
                      🔄 Rotation Payments
                    </h2>

                    <p
                      style={{
                        marginTop: 8,
                        color: "#64748b",
                      }}
                    >
                      Interest and rotation based payments
                    </p>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                      flexWrap: "wrap",
                      justifyContent: "flex-end",
                    }}
                  >
                    <select
                      value={rotationFilter}
                      onChange={(e) => setRotationFilter(e.target.value)}
                      style={{
                        padding: "10px 14px",
                        borderRadius: 12,
                        border: "1px solid #fed7aa",
                        background: "#fff7ed",
                        fontWeight: "600",
                        minWidth: 160,
                      }}
                    >
                      <option value="all">All</option>

                      <option value="pending">Pending</option>

                      <option value="paid">Paid</option>

                      <option value="extended">Extended</option>

                      <option value="due">Due</option>
                    </select>

                    <div
                      style={{
                        display: "flex",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div
                        style={{
                          background: "#fff7ed",
                          color: "#ea580c",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Total: {finalFilteredRotationData.length}
                      </div>

                      <div
                        style={{
                          background: "#f0fdf4",
                          color: "#16a34a",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Paid:{" "}
                        {
                          finalFilteredRotationData.filter(
                            (tx) => tx.status === "paid",
                          ).length
                        }
                      </div>

                      <div
                        style={{
                          background: "#eff6ff",
                          color: "#2563eb",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Extended:{" "}
                        {
                          finalFilteredRotationData.filter(
                            (tx) => tx.extensions?.length > 0,
                          ).length
                        }
                      </div>

                      <div
                        style={{
                          background: "#fef2f2",
                          color: "#dc2626",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Due:{" "}
                        {
                          finalFilteredRotationData.filter((tx) => {
                            const dueDate = new Date(
                              tx.final_due_date || tx.due_date,
                            );

                            dueDate.setHours(0, 0, 0, 0);

                            const today = new Date();

                            today.setHours(0, 0, 0, 0);

                            const paidLate =
                              tx.status === "paid" &&
                              tx.paid_date &&
                              new Date(tx.paid_date) > dueDate;

                            const overdue =
                              tx.status !== "paid" && dueDate < today;

                            return overdue || paidLate;
                          }).length
                        }
                      </div>
                    </div>
                  </div>
                </div>

                <RotationProfile
                  data={finalFilteredRotationData}
                  refresh={fetchData}
                />
              </div>
            </div>
          )}
        </>
        </MobileProfileSection>
      )}

      {/* LOANS */}
      {filteredLoanData.length > 0 && (
        <MobileProfileSection key={`${sessionId}:${name}:Loan Payments`} title="Loan Payments" summary={`${filteredLoanData.length} loans`}>
        <>
          {filteredLoanData.length > 0 && (
            <div
              style={{
                marginBottom: 30,
              }}
            >
              <div
                style={{
                  background: "white",
                  borderRadius: 28,
                  padding: 24,
                  boxShadow: "0 3px 12px rgba(15,23,42,0.06)",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: 20,
                    marginBottom: 24,
                  }}
                >
                  <div>
                    <h2
                      style={{
                        margin: 0,
                        fontSize: 30,
                        fontWeight: "800",
                        color: "#4338ca",
                      }}
                    >
                      💳 Loan Payments
                    </h2>

                    <p
                      style={{
                        marginTop: 8,
                        color: "#64748b",
                      }}
                    >
                      EMI and loan management
                    </p>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                      flexWrap: "wrap",
                      justifyContent: "flex-end",
                    }}
                  >
                    <select
                      value={loanFilter}
                      onChange={(e) => setLoanFilter(e.target.value)}
                      style={{
                        padding: "10px 14px",
                        borderRadius: 12,
                        border: "1px solid #c7d2fe",
                        background: "#eef2ff",
                        fontWeight: "600",
                        minWidth: 160,
                      }}
                    >
                      <option value="all">All</option>
<option value="pending">Pending</option>
<option value="paid">Paid</option>
<option value="settled">Settled</option>
<option value="partial">Partial</option>
<option value="due">Due</option>
                    </select>

                    <div
                      style={{
                        display: "flex",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div
                        style={{
                          background: "#eef2ff",
                          color: "#4338ca",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Total: {filteredLoanData.length}
                      </div>

                      <div
                        style={{
                          background: "#f0fdf4",
                          color: "#16a34a",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Paid:{" "}
                        {
                          filteredLoanData.filter(
  (tx) => tx.status === "paid" && !tx.loan_settlement,
).length
                        }
                      </div>
                      <div
  style={{
    background: "#f3e8ff",
    color: "#7c3aed",
    padding: "10px 16px",
    borderRadius: 14,
    fontWeight: "bold",
  }}
>
  Settled:{" "}
  {
    filteredLoanData.filter(
      (tx) => Boolean(tx.loan_settlement),
    ).length
  }
</div>

                      <div
                        style={{
                          background: "#fff7ed",
                          color: "#ea580c",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Partial:{" "}
                        {
                          filteredLoanData.filter(
  (tx) =>
    tx.status !== "paid" &&
    !tx.loan_settlement &&
    tx.completed_emi > 0 &&
    tx.remaining_emi > 0,
).length
                        }
                      </div>

                      <div
                        style={{
                          background: "#fef2f2",
                          color: "#dc2626",
                          padding: "10px 16px",
                          borderRadius: 14,
                          fontWeight: "bold",
                        }}
                      >
                        Due:{" "}
                        {
                          filteredLoanData.filter((tx) => {
  const dueDate = new Date(tx.due_date);
  dueDate.setHours(0, 0, 0, 0);

  return (
    tx.status !== "paid" &&
    !tx.loan_settlement &&
    tx.remaining_emi > 0 &&
    dueDate < today
  );
}).length
                        }
                      </div>
                    </div>
                  </div>
                </div>

                <LoanProfile
  data={finalFilteredLoanData}
  refresh={fetchData}
  onPaymentSuccess={handleLoanPaymentSuccess}
  onSettlementSuccess={handleLoanSettlementSuccess}
/>
              </div>
            </div>
          )}
        </>
        </MobileProfileSection>
      )}
      {/* ================= ACTIVITY TIMELINE ================= */}

      {activities.length > 0 && (
        <MobileProfileSection key={`${sessionId}:${name}:Activity Timeline`} title="Activity Timeline" summary={`${activities.length} activities`}>
        <div style={{ marginTop: 50 }}>
          <h2
            style={{
              marginBottom: 25,
              color: "#1e293b",
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            📜 Activity Timeline
          </h2>

          <div
            style={{
              position: "relative",
              paddingLeft: 30,
            }}
          >
            {/* LINE */}
            <div
              style={{
                position: "absolute",
                left: 10,
                top: 0,
                bottom: 0,
                width: 3,
                background: "#dbeafe",
                borderRadius: 10,
              }}
            />

            {activities.map((activity, index) => (
              <div
                key={index}
                style={{
                  position: "relative",
                  marginBottom: 22,
                }}
              >
                {/* DOT */}
                <div
                  style={{
                    position: "absolute",
                    left: -26,
                    top: 12,
                    width: 16,
                    height: 16,
                    borderRadius: "50%",
                    background: activity.color,
                    border: "3px solid white",
                    boxShadow: "0 0 0 3px rgba(0,0,0,0.06)",
                  }}
                />

                {/* CARD */}
                <div
                  style={{
                    background: "white",
                    borderRadius: 18,
                    padding: 18,
                    boxShadow: "0 3px 12px rgba(15,23,42,0.06)",

                    borderLeft: `5px solid ${activity.color}`,
                  }}
                >
                  <h3
                    style={{
                      margin: 0,
                      marginBottom: 8,
                      color: activity.color,
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <span>
                      {activity.type === "loan_emi"
                        ? "💳"
                        : activity.type === "rotation_extend"
                          ? "🔁"
                          : activity.type === "normal_payment"
                            ? "💰"
                            : activity.type === "paid_late"
                              ? "⚠️"
                              : activity.type === "paid_ontime"
                                ? "✅"
                                : activity.type === "paid_early"
                                  ? "🚀"
                                  : "📌"}
                    </span>

                    {activity.title}
                  </h3>

                  <p
                    style={{
                      margin: 0,
                      fontWeight: "bold",
                      fontSize: 17,
                    }}
                  >
                    {formatCurrency(activity.amount)}
                  </p>
                  {activity.type === "loan_settled" && (
  <div
    style={{
      marginTop: 10,
      color: "#7c3aed",
      fontWeight: "bold",
    }}
  >
    <p style={{ margin: "4px 0" }}>
      Waived Amount: {formatCurrency(activity.waivedAmount)}
    </p>

    <p style={{ margin: "4px 0" }}>
      Cancelled EMIs: {activity.cancelledEmis}
    </p>
  </div>
)}
                  {activity.penalty > 0 && (
                    <p
                      style={{
                        marginTop: 8,
                        marginBottom: 0,
                        color: "#dc2626",
                        fontWeight: "bold",
                      }}
                    >
                      Penalty: {formatCurrency(activity.penalty)}
                    </p>
                  )}

                  {activity.lateDays && (
                    <p
                      style={{
                        marginTop: 8,
                        marginBottom: 0,
                        color: "#ef4444",
                        fontWeight: "bold",
                      }}
                    >
                      Paid {activity.lateDays} day
                      {activity.lateDays > 1 ? "s" : ""}
                      late
                    </p>
                  )}
                  <p
                    style={{
                      marginTop: 10,
                      marginBottom: 0,
                      color: "#64748b",
                      fontSize: 14,
                    }}
                  >
                    {activity.date
                      ? new Date(activity.date).toDateString()
                      : "No Date"}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
        </MobileProfileSection>
      )}
    </div>
  );
}

export default Profile;
