import React, { useEffect, useState } from "react";
import API from "../services/api";
import { useNavigate } from "react-router-dom";
import usePrivateImage from "../utils/usePrivateImage";
import { formatCurrency } from "../utils/format";
import LoanFinancialSummary from "../components/LoanFinancialSummary";
import { getLoanSummary } from "../utils/loanSummary";

import { getProfileNonLoanAmounts, exportProfileCSV, exportProfilePDF } from "../utils/exportTransactions";

import authAPI from "../services/authApi";

import {
  logout,
  getToken,
  getSessionId,
  getSessionUser,
  isCurrentSession,
  updateSessionUser,
  consumeProfileUpdateNotice,
} from "../utils/session";

import "../styles/myProfile.css";
import AddTransaction from "../components/AddTransaction";


function MyProfile() {
  const navigate = useNavigate();

  const [loanSummary, setLoanSummary] = useState(null);
const [loanSummaryError, setLoanSummaryError] = useState(false);

const [user] = useState(getSessionUser);

const privateProfileImage = usePrivateImage(
  user?.profile_image
);

const [failedProfileImage, setFailedProfileImage] =
  useState(null);

const displayProfileImage =
  privateProfileImage &&
  privateProfileImage !== failedProfileImage
    ? privateProfileImage
    : null;
const [sessionToken] = useState(getToken);

const [sessionId] = useState(getSessionId);
  

  const [openForm, setOpenForm] = useState(false);

  const [showOtpPopup, setShowOtpPopup] = useState(false);

  const [otp, setOtp] = useState("");
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const [notice, setNotice] = useState(null);
  const [otpError, setOtpError] = useState("");
  const [resendUntil, setResendUntil] = useState(0);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (consumeProfileUpdateNotice()) setNotice({ success: true, message: "Your changes have been saved successfully." });
  }, []);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((resendUntil - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [resendUntil]);

  const [loading, setLoading] = useState(false);

  const [profileForm, setProfileForm] = useState({
    name: user?.name || "",

    email: user?.email || "",

    phone: user?.phone || "",
  });

  const [profileImage, setProfileImage] = useState(null);

const [showEditProfile, setShowEditProfile] = useState(false);

const [profileImagePreview, setProfileImagePreview] =
  useState(null);

useEffect(() => {
  setProfileImagePreview(null);

  if (
    !showEditProfile ||
    !profileImage ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  const previewUrl = URL.createObjectURL(profileImage);

  setProfileImagePreview({
    file: profileImage,
    url: previewUrl,
  });

  return () => {
    URL.revokeObjectURL(previewUrl);
  };
}, [
  profileImage,
  showEditProfile,
  sessionToken,
  sessionId,
]);

const selectedImagePreview =
  showEditProfile &&
  profileImagePreview?.file === profileImage &&
  isCurrentSession(sessionToken, sessionId)
    ? profileImagePreview?.url || null
    : null;

    const fallbackAvatar =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' +
    '<rect width="100" height="100" fill="#e2e8f0"/>' +
    '<circle cx="50" cy="35" r="18" fill="#64748b"/>' +
    '<path d="M18 100V85a32 32 0 0 1 64 0v15" fill="#64748b"/>' +
    '</svg>'
  );

    const handleProfileUpdate = async () => {
    if (loading || !isCurrentSession(sessionToken, sessionId)) return;

    try {
      setLoading(true);

      await authAPI.post(
        "/send-profile-update-otp",
        {},
        {
          headers: {
            Authorization: `Bearer ${sessionToken}`,
          },
        },
      );

      if (!isCurrentSession(sessionToken, sessionId)) return;

      setConfirmUpdate(false);
      setShowOtpPopup(true);
      setOtp("");
      setOtpError("");
      setSeconds(60);
      setResendUntil(Date.now() + 60000);
    } catch (error) {
      if (!isCurrentSession(sessionToken, sessionId)) return;

      if (error.response?.status === 429) {
        setSeconds(60);
        setResendUntil(Date.now() + 60000);
      }
      const message = error.response?.data?.message || "Failed to send OTP";
      if (showOtpPopup) setOtpError(message);
      else { setConfirmUpdate(false); setNotice({ message }); }
    } finally {
      setLoading(false);
    }
  };

    const handleVerifyOtp = async () => {
    if (loading || !/^\d{6}$/.test(otp) || !isCurrentSession(sessionToken, sessionId)) return;
    setOtpError("");

    try {
      setLoading(true);

      const formData = new FormData();

      formData.append("otp", otp);
      formData.append("name", profileForm.name);
      formData.append("email", profileForm.email);
      formData.append("phone", profileForm.phone);

      if (profileImage) {
        formData.append("profile_image", profileImage);
      }

      const res = await authAPI.put(
        "/verify-profile-update-otp",
        formData,
        {
          headers: {
            Authorization: `Bearer ${sessionToken}`,
            "Content-Type": "multipart/form-data",
          },
        },
      );

      if (!isCurrentSession(sessionToken, sessionId)) return;

      if (
        !res.data.user?._id ||
        res.data.user._id !== user?._id
      ) {
        throw new Error("Invalid profile response");
      }

      await updateSessionUser(
  res.data.user,
  sessionToken,
  sessionId
);

      window.location.reload();
    } catch (error) {
      if (!isCurrentSession(sessionToken, sessionId)) return;

      setOtpError(
  error.response?.data?.message ||
  "Unable to complete the profile update. Please refresh and check your profile before trying again."
);
    } finally {
      setLoading(false);
    }
  };

  const [reportTransactions, setReportTransactions] = useState([]);
  const [dataState, setDataState] = useState("loading");

  const [stats, setStats] = useState({
    settledLoans: 0,
financialSummaryComplete: false,
    recentActivities: [],

    users: 0,

    transactions: 0,

    incoming: 0,

    outgoing: 0,

    paidIncoming: 0,

    paidOutgoing: 0,

    overdue: 0,

    totalLoans: 0,

    pendingLoans: 0,

    completedLoans: 0,

    riskyUsers: {},
  });



    useEffect(() => {
    const controller = new AbortController();

    if (!isCurrentSession(sessionToken, sessionId)) return;

    API.get("/", {
      signal: controller.signal,
    })
      .then((res) => {
        if (
          controller.signal.aborted ||
          !isCurrentSession(sessionToken, sessionId)
        ) {
          return;
        }

        const data = res.data;
        if (!Array.isArray(data)) throw new Error("Invalid transactions response");


let validatedLoanSummary = null;

try {
  validatedLoanSummary = getLoanSummary(data);
  setLoanSummary(validatedLoanSummary);
  setLoanSummaryError(false);
} catch {
  setLoanSummary(null);
  setLoanSummaryError(true);
}

        let nonLoanComplete = true;
        const usersSet = new Set();

        const activities = [];

        let incoming = 0;
        let outgoing = 0;

        let paidIncoming = 0;
        let paidOutgoing = 0;

        let overdue = 0;

        let totalLoans = 0;
        let pendingLoans = 0;
        let completedLoans = 0;

        const riskyUsers = Object.create(null);

        const today = new Date();

        today.setHours(0, 0, 0, 0);

        data.forEach((tx) => {
          usersSet.add(tx.person_name);

          activities.push({
            id: tx._id,
            name: tx.person_name,

            type: tx.transaction_type,

            status: tx.loan_settlement ? "settled" : tx.status,

            amount: tx.principal_amount,

            date: tx.due_date,
          });

          const due = new Date(tx.due_date);

          due.setHours(0, 0, 0, 0);

          // ================= LOANS =================

if (tx.transaction_type === "loan") {
  // Loan totals are calculated separately
  // using the validated loan summary.
}

          else {
            try {
              const { paid, outstanding } = getProfileNonLoanAmounts(tx);
              if (tx.type === "incoming") {
                incoming += outstanding;
                paidIncoming += paid;
              } else {
                outgoing += outstanding;
                paidOutgoing += paid;
              }
            } catch {
              nonLoanComplete = false;
            }
          }

          // ================= OVERDUE =================

          const paidLate =
            tx.status === "paid" &&
            tx.paid_date &&
            new Date(tx.paid_date) > due;

          if (due < today && tx.status !== "paid") {
            overdue++;
          }

          if (paidLate) {
            overdue++;
          }
        });

        // ================= RECENT ACTIVITIES =================

        const recentActivities = activities
          .sort((a, b) => new Date(b.date) - new Date(a.date))
          .slice(0, 6);

        // ================= RISK USERS =================

        data.forEach((tx) => {
          const due = new Date(tx.due_date);

          due.setHours(0, 0, 0, 0);

          if (due < today && tx.status !== "paid") {
            riskyUsers[tx.person_name] = (riskyUsers[tx.person_name] || 0) + 1;
          }
        });

        // ================= FINAL STATE =================
        const loanComplete = validatedLoanSummary?.isComplete === true;
const financialSummaryComplete = loanComplete && nonLoanComplete;

const settledLoans = loanComplete
  ? validatedLoanSummary.settledLoans
  : null;

if (loanComplete) {
  incoming += validatedLoanSummary.outstandingAmount;
  paidIncoming += validatedLoanSummary.actualReceived;
  paidOutgoing += validatedLoanSummary.principal;

  totalLoans = validatedLoanSummary.totalLoans;
  pendingLoans = validatedLoanSummary.activeLoans;
  completedLoans = validatedLoanSummary.completedLoans;
}

        incoming = Math.round(incoming * 100) / 100;
        outgoing = Math.round(outgoing * 100) / 100;
        paidIncoming = Math.round(paidIncoming * 100) / 100;
        paidOutgoing = Math.round(paidOutgoing * 100) / 100;
        const activeBalance = Math.round((incoming - outgoing) * 100) / 100;

        const totalProfit = Math.round((paidIncoming - paidOutgoing) * 100) / 100;

        const recoveryRate =
          data.length > 0
            ? Math.round(((data.length - overdue) / data.length) * 100)
            : 0;

        const overduePercent =
          data.length > 0 ? Math.round((overdue / data.length) * 100) : 0;

        const loanSuccessRate =
          totalLoans > 0 ? Math.round((completedLoans / totalLoans) * 100) : 0;

        setStats({
          users: usersSet.size,

          transactions: data.length,

          incoming,

          outgoing,

          paidIncoming,

          paidOutgoing,

          overdue,

          recentActivities,

          totalLoans,

          pendingLoans,

          completedLoans,
          settledLoans,
financialSummaryComplete,

          riskyUsers,
          totalProfit,

          activeBalance,

          recoveryRate,

          overduePercent,

          loanSuccessRate,
        });
        setReportTransactions(data);
        setDataState("ready");
      })

            .catch(() => {
        if (
          controller.signal.aborted ||
          !isCurrentSession(sessionToken, sessionId)
        ) {
          return;
        }

        setDataState("error");
        console.error("Failed to load profile transactions");
      });

    return () => controller.abort();
}, [sessionToken, sessionId]);

if (!isCurrentSession(sessionToken, sessionId)) {
  return null;
}
const displayFinancialAmount = (amount) =>
  dataState === "ready" && stats.financialSummaryComplete && Number.isFinite(amount)
    ? formatCurrency(amount)
    : "Unavailable";

const displayLoanCount = (count) =>
  dataState === "ready" && loanSummary?.isComplete === true
    ? count
    : "Unavailable";
  const ready = dataState === "ready";
  const count = (value) => ready ? value : "Unavailable";
  const edit = () => {
    setProfileForm({ name: user?.name || "", email: user?.email || "", phone: user?.phone || "" });
    setProfileImage(null);
    setOtp("");
    setOtpError("");
    setConfirmUpdate(false);
    setShowEditProfile(true);
  };
  const canExport = ready && stats.financialSummaryComplete;
  const downloadReport = (format) => {
    if (!canExport || !isCurrentSession(sessionToken, sessionId)) return;
    try {
      const input = { stats, transactions: reportTransactions };
      if (format === "pdf") exportProfilePDF(input);
      else exportProfileCSV(input);
    } catch {
      if (isCurrentSession(sessionToken, sessionId)) setNotice({ message: "Unable to generate a verified financial report." });
    }
  };
  const metrics = [
    ["Total users", count(stats.users)],
    ["Transactions", count(stats.transactions)],
    ["Outstanding incoming", displayFinancialAmount(stats.incoming)],
    ["Outstanding outgoing", displayFinancialAmount(stats.outgoing)],
    ["Recorded incoming", displayFinancialAmount(stats.paidIncoming)],
    ["Recorded outgoing", displayFinancialAmount(stats.paidOutgoing)],
    ["Net outstanding balance", displayFinancialAmount(stats.activeBalance)],
    ["Recorded net cash position", displayFinancialAmount(stats.totalProfit)],
    ["Overdue or paid late", count(stats.overdue)],
    ["Records without overdue flags", ready && stats.transactions ? `${stats.recoveryRate}%` : "Unavailable"],
  ];
  return (
    <main className="mp-page">
      <header className="mp-heading">
        <div><h1>My Profile</h1><p>Manage your account and financial portfolio.</p></div>
        <div className="mp-actions">
          <button onClick={() => navigate("/")}>Dashboard</button>
          <button onClick={() => navigate("/users")}>User Profiles</button>
          <button className="mp-primary" onClick={() => setOpenForm(true)}>+ Add Transaction</button>
        </div>
      </header>
      <div className="mp-account-grid">
        <section className="mp-panel mp-identity">
          <img className="mp-avatar" src={displayProfileImage || fallbackAvatar} alt="Profile" onError={() => setFailedProfileImage(displayProfileImage)} />
          <h2>{user?.name || "My account"}</h2><p>{user?.email}</p>
          <button className="mp-primary" onClick={edit}>Edit Profile</button>
          <button onClick={logout}>Logout</button>
        </section>
        <section className="mp-panel">
          <h2 className="mp-section-title">Account Details</h2>
          <dl className="mp-details">
            <div><dt>Full name</dt><dd>{user?.name || "Not provided"}</dd></div>
            <div><dt>Email address</dt><dd>{user?.email || "Not provided"}</dd></div>
            <div><dt>Phone number</dt><dd>{user?.phone || "Not provided"}</dd></div>
          </dl>
          <h2 className="mp-section-title">Account Security</h2>
          <div className="mp-body"><strong>Email OTP verification</strong><p>Profile changes require verification through your email.</p></div>
        </section>
      </div>
      {dataState === "loading" && <p role="status">Loading financial records...</p>}
      {dataState === "error" && <div role="alert" className="mp-notice">Unable to load financial records. <button onClick={() => window.location.reload()}>Retry</button></div>}
      {ready && !stats.financialSummaryComplete && <p role="alert" className="mp-notice">Combined totals are unavailable until financial records are verified.</p>}
      <section className="mp-panel">
        <h2 className="mp-section-title">Financial Overview</h2>
        <div className="mp-metrics">{metrics.map(([label, value]) => <div className="mp-metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        <p className="mp-note">Recorded amounts exclude unrecorded historical rotation interest and non-loan initial cash flows. Net cash position is not total profit or a bank balance.</p>
      </section>
      <section className="mp-panel">
        <h2 className="mp-section-title">Loan Overview</h2>
        <div className="mp-metrics">{[["Total loans",stats.totalLoans],["Active loans",stats.pendingLoans],["Completed loans",stats.completedLoans],["Settled loans",stats.settledLoans]].map(([label,value]) => <div className="mp-metric" key={label}><span>{label}</span><strong>{displayLoanCount(value)}</strong></div>)}</div>
        {loanSummaryError && <p role="alert" className="mp-notice">Unable to calculate loan totals.</p>}
        {ready && <LoanFinancialSummary summary={loanSummary} />}
      </section>
      <div className="mp-account-grid mp-record-grid">
        <section className="mp-panel"><h2 className="mp-section-title">Records by Due Date</h2>
          <div className="mp-body">{!ready ? "Unavailable" : !stats.recentActivities.length ? "No records found." : stats.recentActivities.map((item,index) => <div className="mp-record" key={item.id || index}><div><strong>{item.name}</strong><p>{item.type} Â· {item.status}</p></div><div><strong>{formatCurrency(item.amount)}</strong><p>Due: {new Date(item.date).toLocaleDateString("en-IN")}</p></div></div>)}</div>
        </section>
        <section className="mp-panel"><h2 className="mp-section-title">Current Overdue Users</h2><div className="mp-body">{!ready ? "Unavailable" : !Object.keys(stats.riskyUsers).length ? "No current overdue users." : Object.entries(stats.riskyUsers).map(([name,total]) => <div className="mp-record" key={name}><strong>{name}</strong><span>{total} overdue</span></div>)}</div></section>
      </div>
      <section className="mp-panel"><h2 className="mp-section-title">Report Downloads</h2><div className="mp-body">
        <div className="mp-record"><div><strong>Financial Report</strong><p>PDF document</p></div><button disabled={!canExport} onClick={() => downloadReport("pdf")}>Download PDF</button></div>
        <div className="mp-record"><div><strong>Financial Data</strong><p>CSV spreadsheet</p></div><button disabled={!canExport} onClick={() => downloadReport("csv")}>Download CSV</button></div>
        <p>{canExport ? "Reports include recorded transactions and loan settlement details." : "Reports are unavailable until financial records are verified."}</p>
      </div></section>
      {showEditProfile && !showOtpPopup && !confirmUpdate && !notice && <div className="mp-overlay"><section className="mp-dialog" role="dialog" aria-modal="true" aria-labelledby="mp-edit-title"><h2 id="mp-edit-title">Edit Profile</h2>
        <img className="mp-avatar" src={selectedImagePreview || displayProfileImage || fallbackAvatar} alt="Profile preview" onError={(e) => { if(e.currentTarget.src !== fallbackAvatar) e.currentTarget.src = fallbackAvatar; }} />
        {[["name","Full name","text"],["email","Email","email"],["phone","Phone","tel"]].map(([key,label,type]) => <label key={key}>{label}<input type={type} disabled={loading} value={profileForm[key]} onChange={(e) => setProfileForm({...profileForm,[key]:e.target.value})} /></label>)}
        <label>Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={loading} onChange={(e) => setProfileImage(e.target.files[0] || null)} /></label>
        <div className="mp-actions"><button disabled={loading} onClick={() => setShowEditProfile(false)}>Cancel</button><button className="mp-primary" disabled={loading} onClick={() => setConfirmUpdate(true)}>Save Changes</button></div>
      </section></div>}
      {confirmUpdate && !notice && <div className="mp-overlay"><section className="mp-dialog mp-verification" role="dialog" aria-modal="true" aria-labelledby="mp-confirm-title">
        <span className="mp-status-icon" aria-hidden="true">✓</span><h2 id="mp-confirm-title">Confirm profile update</h2><p>Verify your identity using your currently registered email before saving changes.</p>
        <button className="mp-primary" disabled={loading || seconds > 0} onClick={handleProfileUpdate}>{loading ? "Sending..." : seconds > 0 ? `Wait ${seconds}s` : "Send OTP"}</button><button disabled={loading} onClick={() => setConfirmUpdate(false)}>Cancel</button>
      </section></div>}
      {showOtpPopup && !notice && <div className="mp-overlay"><section className="mp-dialog mp-verification" role="dialog" aria-modal="true" aria-labelledby="mp-otp-title">
        <span className="mp-status-icon" aria-hidden="true">✉</span><h2 id="mp-otp-title">Verify your email</h2><p>Enter the 6-digit code sent to your registered email. The code expires after 10 minutes.</p>
        <label>Verification code<input className="mp-otp-input" value={otp} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={loading} onChange={(e) => {setOtp(e.target.value.replace(/[^0-9]/g, "").slice(0,6));setOtpError("");}} /></label>
        {otpError && <p className="mp-inline-error" role="alert">{otpError}</p>}
        <button className="mp-primary" disabled={loading || otp.length !== 6} onClick={handleVerifyOtp}>{loading ? "Please wait..." : "Verify & Update"}</button>
        <button disabled={loading || seconds > 0} onClick={handleProfileUpdate}>{seconds > 0 ? `Resend OTP in 00:${String(seconds).padStart(2,"0")}`.replace("00:60","01:00") : "Resend OTP"}</button>
        <button disabled={loading} onClick={() => {setOtp("");setOtpError("");setShowOtpPopup(false);}}>Cancel</button>
      </section></div>}
      {notice && <div className="mp-overlay"><section className="mp-dialog mp-verification" role="alertdialog" aria-modal="true" aria-labelledby="mp-notice-title"><span className={`mp-status-icon ${notice.success ? "mp-success" : "mp-error"}`} aria-hidden="true">{notice.success ? "✓" : "!"}</span><h2 id="mp-notice-title">{notice.success ? "Profile updated!" : "Unable to complete request"}</h2><p>{notice.message}</p><button className={`mp-primary ${notice.success ? "mp-success-button" : ""}`} onClick={() => setNotice(null)}>{notice.success ? "Done" : "Close"}</button></section></div>}
      {openForm && <div className="mp-overlay"><section className="mp-dialog" role="dialog" aria-modal="true" aria-label="Add transaction"><button onClick={() => setOpenForm(false)}>Close</button><AddTransaction refresh={() => {if(isCurrentSession(sessionToken,sessionId)) window.location.reload();}} /></section></div>}
    </main>
  );
}
export default MyProfile;
