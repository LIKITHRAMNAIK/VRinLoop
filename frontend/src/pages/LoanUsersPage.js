import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { formatCurrency } from "../utils/format";
import API from "../services/api";
import AddTransaction from "../components/AddTransaction";
import "../styles/loanUsersProfile.css";
import { getLoanSummary } from "../utils/loanSummary";
import {
  getToken,
  getSessionId,
  isCurrentSession,
} from "../utils/session";

function LoanUsersPage() {
  const [data, setData] = useState([]);
  const [openForm, setOpenForm] = useState(false);
  const [expandedUsers, setExpandedUsers] = useState(() => new Set());
  const toggleUser = (name) => {
    setExpandedUsers(previous => {
      const next = new Set(previous);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
const [loading, setLoading] = useState(true);
const [error, setError] = useState("");

const [sessionToken] = useState(getToken);
const [sessionId] = useState(getSessionId);

const navigate = useNavigate();

useEffect(() => {
  const controller = new AbortController();

  if (!isCurrentSession(sessionToken, sessionId)) {
    return () => controller.abort();
  }

  API.get("/", { signal: controller.signal })
    .then((res) => {
      if (
        controller.signal.aborted ||
        !isCurrentSession(sessionToken, sessionId)
      ) {
        return;
      }

      if (!Array.isArray(res.data)) {
        throw new Error("Invalid transaction response.");
      }

      setData(res.data);
      setLoading(false);
    })
    .catch(() => {
      if (
        controller.signal.aborted ||
        !isCurrentSession(sessionToken, sessionId)
      ) {
        return;
      }

      setData([]);
      setError("Unable to load loan profiles.");
      setLoading(false);
    });

  return () => controller.abort();
}, [sessionToken, sessionId]);

const loanData = data.filter(
  (tx) => tx.transaction_type === "loan"
);

const groupedUsers = new Map();

loanData.forEach((tx) => {
  if (!groupedUsers.has(tx.person_name)) {
    groupedUsers.set(tx.person_name, []);
  }

  groupedUsers.get(tx.person_name).push(tx);
});

const users = Array.from(
  groupedUsers,
  ([name, loans]) => {
    let summary = null;

    try {
      summary = getLoanSummary(loans);
    } catch {
      summary = null;
    }

    const isComplete = summary?.isComplete === true;

    let totalLatePayments = 0;

    if (isComplete) {
      loans.forEach((loan) => {
        loan.emi_history?.forEach((emi) => {
          if (emi.status === "late") {
            totalLatePayments++;
          }
        });
      });
    }

    return {
      name,
      isComplete,
      totalLoans: loans.length,
      activeLoans: summary?.activeLoans ?? 0,
      completedLoans: summary?.completedLoans ?? 0,
      settledLoans: summary?.settledLoans ?? 0,
      totalBorrowed: summary?.principal ?? 0,
      totalRemaining: summary?.outstandingAmount ?? 0,
      actualReceived: summary?.actualReceived ?? 0,
      waivedAmount: summary?.waivedAmount ?? 0,
      totalEmis: summary?.totalEmis ?? 0,
      paidEmis: summary?.completedEmis ?? 0,
      cancelledEmis: summary?.cancelledEmis ?? 0,
      totalLatePayments,
    };
  }
);

if (!isCurrentSession(sessionToken, sessionId)) {
  return null;
}

if (loading || error) {
  return (
    <div style={{ padding: 30 }}>
      <p role={error ? "alert" : "status"}>
        {error || "Loading loan profiles..."}
      </p>

      {error && (
        <button onClick={() => navigate("/")}>
          Back to Dashboard
        </button>
      )}
    </div>
  );
}

  return (
    <main className="lup-page">
      <nav className="lup-nav" aria-label="Loan profile navigation">
        <button type="button" onClick={() => navigate("/")}>Dashboard</button>
        <button type="button" onClick={() => navigate("/my-profile")}>My Profile</button>
        <button type="button" className="lup-primary" onClick={() => setOpenForm(true)}>+ Add Transaction</button>
      </nav>
      {openForm && (
        <div className="lup-overlay" onClick={() => setOpenForm(false)}>
          <div className="lup-dialog" role="dialog" aria-modal="true" aria-label="Add Transaction" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="lup-close" onClick={() => setOpenForm(false)}>Close</button>
            <AddTransaction refresh={() => { if (isCurrentSession(sessionToken, sessionId)) window.location.reload(); }} />
          </div>
        </div>
      )}
      <header className="lup-heading">
        <h1>Loan Profiles</h1>
        <p>Advanced EMI tracking, repayment analytics and loan health monitoring</p>
      </header>
      <div className="lup-grid">
        {users.map((user, index) => {
          if (!user.isComplete) {
            return (
              <div key={user.name} className="loan-financial-warning" role="alert">
                <h3>{user.name}</h3>
                Loan financial totals require verification.
              </div>
            );
          }
          const progress = user.totalEmis === 0 ? 0 : Math.round((user.paidEmis / user.totalEmis) * 100);
          const risk = user.totalLatePayments === 0 ? "LOW" : user.totalLatePayments <= 3 ? "MEDIUM" : "HIGH";
          const expanded = expandedUsers.has(user.name);
          const contentId = `lup-content-${index}`;
          const openProfile = () => navigate(`/profile/${encodeURIComponent(user.name)}`);
          return (
            <article key={user.name} className={`lup-card ${expanded ? "lup-expanded" : ""}`}>
              <button type="button" className="lup-mobile-toggle" onClick={() => toggleUser(user.name)} aria-expanded={expanded} aria-controls={contentId}>
                <span className="lup-avatar" aria-hidden="true">{user.name.charAt(0)}</span>
                <span className="lup-name">{user.name}</span>
                <span className="lup-arrow" aria-hidden="true">{expanded ? "\u25B2" : "\u25BC"}</span>
              </button>
              <button type="button" className="lup-desktop-heading" onClick={openProfile}>
                <span className="lup-avatar" aria-hidden="true">{user.name.charAt(0)}</span>
                <span className="lup-identity"><strong className="lup-name">{user.name}</strong><small>Loan Analytics Profile</small></span>
                <span aria-hidden="true">{"\u203A"}</span>
              </button>
              <div className="lup-content" id={contentId}>
                <div className="lup-metrics">
                  {[["Total Loans",user.totalLoans,"total"],["Completed",user.completedLoans,"completed"],["Active Loans",user.activeLoans,"active"],["Settled Loans",user.settledLoans,"settled"]].map(([label,value,tone]) => (
                    <div className={`lup-metric lup-${tone}`} key={label}><span>{label}</span><strong>{value}</strong></div>
                  ))}
                </div>
                <div className="lup-row"><span>Risk Level</span><strong className={`lup-risk-${risk.toLowerCase()}`}>{risk}</strong></div>
                <div className="lup-row"><span>Cancelled EMIs</span><strong>{user.cancelledEmis}</strong></div>
                <div className="lup-progress">
                  <div className="lup-row"><span>EMIs Actually Paid</span><strong>{progress}%</strong></div>
                  <div className="lup-track" role="progressbar" aria-label="EMIs actually paid" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div style={{width: `${progress}%`}} /></div>
                </div>
                <div className="lup-balance">
                  <span>Remaining Loan Balance</span>
                  <strong>{formatCurrency(user.totalRemaining)}</strong>
                  <div className="lup-row"><span>Actual Received</span><b>{formatCurrency(user.actualReceived)}</b></div>
                  <div className="lup-row"><span>Waived Amount</span><b>{formatCurrency(user.waivedAmount)}</b></div>
                </div>
                <button type="button" className="lup-view" onClick={openProfile}>View Loan Profile <span aria-hidden="true">{"\u2192"}</span></button>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

export default LoanUsersPage;
