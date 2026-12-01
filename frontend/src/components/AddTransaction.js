import React, { useState, useEffect, useRef } from "react";
import API from "../services/api";
import "../styles/addTransaction.css";
import {
  getToken,
  getSessionId,
  isCurrentSession,
} from "../utils/session";

const addMonthsClamped = (dateString, months) => {
  if (
    typeof dateString !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateString)
  ) {
    return "";
  }

  const [year, month, day] = dateString
    .split("-")
    .map(Number);

  const monthIndex = year * 12 + (month - 1) + months;

  const targetYear = Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;

  const isLeapYear =
    targetYear % 400 === 0 ||
    (targetYear % 4 === 0 && targetYear % 100 !== 0);

  const days = [
    31,
    isLeapYear ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
  ];

  const targetDay = Math.min(
    day,
    days[targetMonth]
  );

  return [
    String(targetYear).padStart(4, "0"),
    String(targetMonth + 1).padStart(2, "0"),
    String(targetDay).padStart(2, "0"),
  ].join("-");
};

const inputStyle = {
  width: "100%",
  padding: "8px",
  borderRadius: "8px",
  border: "1px solid #ccc",
  outline: "none",
};

const addBtn = {
  background: "#4CAF50",
  color: "white",
  border: "none",
  padding: "8px 16px",
  borderRadius: "8px",
  cursor: "pointer",
};

const closeBtn = {
  background: "#f44336",
  color: "white",
  border: "none",
  padding: "8px 16px",
  borderRadius: "8px",
  cursor: "pointer",
};
function ChoiceButtons({ name, value, onChange, options, tone = "blue", label }) {
  return (
    <div className={`at-choices at-${tone}`} role="group" aria-label={label}>
      {options.map(([option, text, icon]) => (
        <button key={option} type="button" aria-pressed={value === option}
          className={`at-choice at-${option}${value === option ? " at-selected" : ""}`}
          onClick={() => onChange({ target: { name, value: option } })}>
          <span aria-hidden="true">{icon}</span><span>{text}</span>
        </button>
      ))}
    </div>
  );
}

function AddTransaction({ refresh }) {
  const [sessionToken] = useState(getToken);
  const [sessionId] = useState(getSessionId);
  const submittingRef = useRef(false);

  const [successModal, setSuccessModal] = useState(false);
const [names, setNames] = useState([]);
const [showNameSuggestions, setShowNameSuggestions] = useState(false);  const [form, setForm] = useState({
    rotation_entry_mode: "new",
    person_name: "",
    type: "incoming",

    transaction_type: "rotation",

    entry_mode: "new",

    principal_amount: "",
    base_interest: "",

    start_date: "",
    due_date: "",

    paid_date: "",

    notes: "",

    loan_duration: "",
    emi_amount: "",
    interest_type: "flat",

    loan_mode: "new",
    already_paid_months: 0,
    last_paid_date: "",
  });
  const nameQuery = form.person_name.trim().toLowerCase();

const matchingNames =
  nameQuery && isCurrentSession(sessionToken, sessionId)
    ? [...new Map(
        names
          .filter((n) => typeof n === "string" && n.trim())
          .map((n) => [n.trim().toLowerCase(), n.trim()])
      ).values()]
        .filter((n) => n.toLowerCase().includes(nameQuery))
        .sort((a, b) => a.localeCompare(b))
    : [];
  const isRotation = form.transaction_type === "rotation";
  const isNormal = form.transaction_type === "normal";
  const isLoan = form.transaction_type === "loan";
  const [completedInstallments, setCompletedInstallments] = useState([
    {
      amount: "",
      date: "",
    },
  ]);

  const completedNormal = isNormal && form.entry_mode === "completed";
  const completedRotation = isRotation && form.rotation_entry_mode === "completed";
  const resetHistory = () => {
    setCompletedInstallments([{ amount: "", date: "" }]);
    setRotationExtension(false);
    setExtensionData({ new_due_date: "", extra_interest: "", interest_paid: false });
  };

  const [rotationExtension, setRotationExtension] = useState(false);

  const [extensionData, setExtensionData] = useState({
    new_due_date: "",
    extra_interest: "",
    interest_paid: false,
  });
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

      const unique = [...new Set(res.data.map((tx) => tx.person_name))];
      setNames(unique);
    })
    .catch(() => {
      if (
        controller.signal.aborted ||
        !isCurrentSession(sessionToken, sessionId)
      ) {
        return;
      }

      console.error("Unable to load transaction names.");
    });

  return () => controller.abort();
}, [sessionToken, sessionId]);

  const handleChange = (e) => {
    let { name, value } = e.target;

    if (name === "person_name") {
      value = value.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    }

    if (submittingRef.current || successModal) return;
    if (name === "transaction_type") {
      if (value === form.transaction_type) return;
      resetHistory();
      setForm(prev => ({ ...prev, transaction_type: value,
        type: value === "loan" ? "outgoing" : prev.transaction_type === "loan" ? "incoming" : prev.type,
        entry_mode: "new", rotation_entry_mode: "new", loan_mode: "new",
        base_interest: "", loan_duration: "", emi_amount: "", already_paid_months: 0,
        last_paid_date: "", start_date: "", due_date: "", paid_date: "" }));
      return;
    }
    if (name === "entry_mode" || name === "rotation_entry_mode") {
      if (value !== form[name]) resetHistory();
    }
    if (name === "loan_mode" && value !== form.loan_mode) {
      setForm(prev => ({ ...prev, loan_mode: value, already_paid_months: 0,
        last_paid_date: "", start_date: "", due_date: "" }));
      return;
    }
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
  e.preventDefault();

  if (
    submittingRef.current ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  submittingRef.current = true;

  try {
      const history = completedNormal || completedRotation ? completedInstallments : [];
      if ((completedNormal || completedRotation) && (!history.length || history.some(inst => !inst || !Number.isFinite(Number(inst.amount)) || Number(inst.amount) <= 0 || !inst.date))) {
        alert("Enter a positive amount and date for each completed payment.");
        return;
      }
      if (completedRotation && history.length !== 1) {
        alert("Enter one final rotation payment.");
        return;
      }
      await API.post("/add", {
        extensions: completedRotation && rotationExtension
          ? [
              {
                old_due_date: form.due_date,

                new_due_date: extensionData.new_due_date,

                extra_interest: Number(extensionData.extra_interest),

                interest_paid: extensionData.interest_paid,
              },
            ]
          : [],
        person_name: form.person_name.trim(),
        type: form.type,
        transaction_type: form.transaction_type,
        principal_amount: Number(form.principal_amount),
        base_interest: isNormal ? 0 : Number(form.base_interest),
        start_date: form.start_date,
        due_date: form.due_date,
        notes: form.notes,
        loan_duration: isLoan ? Number(form.loan_duration) : 0,
        emi_amount: isLoan ? Number(form.emi_amount) : 0,
        interest_type: form.interest_type,

        entry_mode: isNormal ? form.entry_mode : "new",
        rotation_entry_mode: isRotation ? form.rotation_entry_mode : "new",

        paid_date: history.length ? history[history.length - 1].date : "",
        loan_mode: isLoan ? form.loan_mode : "new",
        already_paid_months: isLoan && form.loan_mode === "existing" ? Number(form.already_paid_months) : 0,
        last_paid_date: isLoan && form.loan_mode === "existing" ? form.last_paid_date : "",

        installments: history.map((inst) => ({
          amount: Number(inst.amount),

          date: inst.date,
        })),

        paid_amount: history.reduce(
          (sum, inst) => sum + Number(inst.amount),

          0,
        ),
            });

      if (!isCurrentSession(sessionToken, sessionId)) {
        return;
      }

      setSuccessModal(true);

      setForm({
        person_name: "",
        type: "incoming",

        transaction_type: "rotation",

        entry_mode: "new",
        rotation_entry_mode: "new",

        principal_amount: "",
        base_interest: "",

        start_date: "",
        due_date: "",

        paid_date: "",

        notes: "",

        loan_duration: "",

        emi_amount: "",

        interest_type: "flat",

        loan_mode: "new",

        already_paid_months: 0,

        last_paid_date: "",
      });

      setRotationExtension(false);

      setExtensionData({
        new_due_date: "",
        extra_interest: "",
        interest_paid: false,
      });

      setCompletedInstallments([
        {
          amount: "",
          date: "",
        },
      ]);
    } catch {
  if (!isCurrentSession(sessionToken, sessionId)) {
    return;
  }

  alert(
    "Unable to confirm transaction creation. Please refresh and check before retrying."
  );
} finally {
  submittingRef.current = false;
}
  };

  useEffect(() => {
    if (
      isLoan &&
      form.principal_amount !== "" &&
      form.base_interest !== "" &&
      Number.isFinite(Number(form.principal_amount)) && Number(form.principal_amount) > 0 &&
      Number.isFinite(Number(form.base_interest)) && Number(form.base_interest) >= 0 &&
      Number.isInteger(Number(form.loan_duration)) && Number(form.loan_duration) > 0
    ) {
      const total = Number(form.principal_amount) + Number(form.base_interest);

      const emi = Math.ceil(total / Number(form.loan_duration));

let nextDueDate;
let calculatedStartDate;

// EXISTING LOAN
if (
  form.loan_mode === "existing" &&
  form.last_paid_date &&
  Number(form.already_paid_months) > 0
) {
  const paidMonths = Number(form.already_paid_months);

  // Calculate next EMI due date
  nextDueDate = addMonthsClamped(
    form.last_paid_date,
    1
  );

  // Calculate original loan start date
  calculatedStartDate = addMonthsClamped(
    form.last_paid_date,
    -(paidMonths - 1)
  );
}

      setForm((prev) => ({
  ...prev,

  emi_amount: emi,

  start_date: calculatedStartDate ?? prev.start_date,

  due_date: nextDueDate ?? prev.due_date,
}));
    } else if (isLoan) {
      setForm(prev => ({ ...prev, emi_amount: "" }));
    }
  }, [
    form.principal_amount,
    form.base_interest,
    form.loan_duration,
    form.last_paid_date,
    form.already_paid_months,
    form.loan_mode,
        isLoan,
  ]);

  if (!isCurrentSession(sessionToken, sessionId)) {
    return null;
  }

  return (
    <form
      className="at-form"
      onSubmit={handleSubmit}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "12px",
      }}
    >
      <h2 className="at-title">Add Transaction</h2>

      <div>
        <label>Transaction Type</label>
        <br />
        <ChoiceButtons name="transaction_type" label="Transaction Type" tone="blue"
          value={form.transaction_type} onChange={handleChange}
          options={[["normal", "Normal", "▤"], ["rotation", "Rotation", "↻"], ["loan", "Loan", "▣"]]} />
      </div>
      {/* ENTRY MODE ONLY FOR NORMAL */}

      {form.transaction_type === "normal" && (
        <div>
          <label>Entry Mode</label>
          <br />

          <ChoiceButtons name="entry_mode" label="Entry Mode" tone="purple"
          value={form.entry_mode} onChange={handleChange}
          options={[["new", "New Payment", "+"], ["completed", "Completed Payment", "✓"]]} />
        </div>
      )}

      {/* ROTATION ENTRY MODE */}

      {form.transaction_type === "rotation" && (
        <div>
          <label>Rotation Mode</label>
          <br />

          <ChoiceButtons name="rotation_entry_mode" label="Rotation Mode" tone="purple"
          value={form.rotation_entry_mode || "new"} onChange={handleChange}
          options={[["new", "New Rotation", "+"], ["completed", "Completed Rotation", "✓"]]} />
        </div>
      )}
      {/* NAME */}
<div style={{ position: "relative" }}>
  <label>Name</label>
  <br />

  <input
    name="person_name"
    placeholder="Enter name"
    value={form.person_name}
    autoComplete="off"
    onChange={(e) => {
      handleChange(e);
      setShowNameSuggestions(true);
    }}
    onFocus={() => setShowNameSuggestions(true)}
    onBlur={() => setShowNameSuggestions(false)}
    onKeyDown={(e) => {
      if (e.key === "Escape") {
        setShowNameSuggestions(false);
      }
    }}
    required
    style={inputStyle}
  />

  {showNameSuggestions &&
    !successModal &&
    matchingNames.length > 0 && (
      <div className="at-name-suggestions">
        {matchingNames.map((name) => (
          <button
            key={name}
            type="button"
            className="at-name-option"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (
                submittingRef.current ||
                successModal ||
                !isCurrentSession(sessionToken, sessionId)
              ) {
                return;
              }

              setForm((prev) => ({
                ...prev,
                person_name: name,
              }));

              setShowNameSuggestions(false);
            }}
          >
            <span aria-hidden="true">👤</span>
            <span>{name}</span>
          </button>
        ))}
      </div>
    )}
</div>

      {/* TYPE */}

      {form.transaction_type !== "loan" && (
        <>
          <label>Type</label>

          <ChoiceButtons name="type" label="Type" tone="direction"
          value={form.type} onChange={handleChange}
          options={[["incoming", "Incoming", "↙"], ["outgoing", "Outgoing", "↗"]]} />
        </>
      )}

      {/* AMOUNT */}
      <div>
        <label>
          {isNormal
            ? "Principal Amount"
            : isLoan
              ? "Loan Details"
              : "Amount Details"}
        </label>
        <br />

        {isRotation && (
          <div style={{ display: "flex", gap: "10px" }}>
            <input
              type="number"
              name="principal_amount"
              placeholder="Principal"
              value={form.principal_amount}
              onChange={handleChange}
              min="0"
              max="10000000"
              required
              style={{ ...inputStyle, flex: 1 }}
            />

            <input
              type="number"
              name="base_interest"
              placeholder="Interest"
              value={form.base_interest}
              onChange={handleChange}
              min="0"
              max="10000000"
              required
              style={{ ...inputStyle, flex: 1 }}
            />
          </div>
        )}

        {form.transaction_type === "loan" && (
          <div
            style={{
              marginTop: 15,
              padding: 22,
              background: "linear-gradient(135deg, #f3ecff, #e7ddff)",
              borderRadius: 18,
              border: "1px solid #d5c2ff",
              boxShadow: "0 4px 14px rgba(94,53,177,0.12)",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <h3
              style={{
                margin: 0,
                color: "#5E35B1",
                fontSize: 24,
                fontWeight: "700",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              💳 Loan Details
            </h3>
            <ChoiceButtons name="loan_mode" label="Loan Mode" tone="purple"
          value={form.loan_mode} onChange={handleChange}
          options={[["new", "New Loan", "+"], ["existing", "Existing Loan", "↻"]]} />
            {/* LOAN AMOUNT */}
            <input
              type="number"
              name="principal_amount"
              placeholder="Loan Amount"
              value={form.principal_amount}
              onChange={handleChange}
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: 12,
                border: "1px solid #cdb7ff",
                background: "#ffffff",
                fontSize: 15,
                outline: "none",
                boxSizing: "border-box",
              }}
            />

            {/* TOTAL INTEREST */}
            <input
              type="number"
              name="base_interest"
              placeholder="Total Interest"
              value={form.base_interest}
              onChange={handleChange}
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: 12,
                border: "1px solid #cdb7ff",
                background: "#ffffff",
                fontSize: 15,
                outline: "none",
                boxSizing: "border-box",
              }}
            />
            {/* DURATION */}
            <input
              type="number"
              name="loan_duration"
              placeholder="Loan Duration (Months)"
              value={form.loan_duration}
              onChange={(e) =>
                setForm({
                  ...form,
                  loan_duration: e.target.value,
                })
              }
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: 12,
                border: "1px solid #cdb7ff",
                background: "#ffffff",
                fontSize: 15,
                outline: "none",
                boxSizing: "border-box",
              }}
            />

            {/* EMI */}
            <input
              type="number"
              placeholder="Monthly EMI Amount"
              value={form.emi_amount}
              readOnly
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: 12,
                border: "1px solid #cdb7ff",
                background: "#ffffff",
                fontSize: 15,
                outline: "none",
                boxSizing: "border-box",
              }}
            />

            {form.loan_mode === "existing" && (
              <>
                <label
                  style={{
                    color: "#5E35B1",
                    fontWeight: "600",
                  }}
                >
                  Already Paid EMIs
                </label>
                <input
                  type="number"
                  name="already_paid_months"
                  min="0"
                  max={form.loan_duration || 0}
                  placeholder="Already Paid Months"
                  value={form.already_paid_months}
                  onChange={handleChange}
                  style={{
                    width: "100%",
                    padding: "14px 16px",
                    borderRadius: 12,
                    border: "1px solid #cdb7ff",
                    background: "#ffffff",
                    fontSize: 15,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
                <label
                  style={{
                    color: "#5E35B1",
                    fontWeight: "600",
                  }}
                >
                  Last EMI Paid Date
                </label>
                <input
                  type="date"
                  name="last_paid_date"
                  value={form.last_paid_date}
                  onChange={handleChange}
                  style={{
                    width: "100%",
                    padding: "14px 16px",
                    borderRadius: 12,
                    border: "1px solid #cdb7ff",
                    background: "#ffffff",
                    fontSize: 15,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </>
            )}
          </div>
        )}

        {isNormal && (
          <input
            type="number"
            name="principal_amount"
            placeholder="Enter amount"
            value={form.principal_amount}
            onChange={handleChange}
            min="0"
            max="10000000"
            required
            style={inputStyle}
          />
        )}
      </div>

      {/* START DATE */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <label style={{ width: "100px" }}>Start Date</label>
        <input
          type="date"
          name="start_date"
          value={form.start_date}
          onChange={handleChange}
          required
          style={{ ...inputStyle, flex: 1 }}
        />
      </div>

      {/* DUE DATE */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <label style={{ width: "100px" }}>
          {isLoan ? "EMI Due Date" : "Due Date"}
        </label>
        <input
          type="date"
          name="due_date"
          value={form.due_date}
          onChange={handleChange}
          required
          style={{ ...inputStyle, flex: 1 }}
        />
      </div>
      {completedRotation && (
        <div
          style={{
            marginTop: 18,
            padding: 16,
            borderRadius: 16,
            background: "#fff7ed",
            border: "1px solid #fdba74",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 14,
            }}
          >
            <h4
              style={{
                margin: 0,
                color: "#c2410c",
              }}
            >
              Extension Details
            </h4>

            <label
              style={{
                fontWeight: "bold",
                fontSize: 14,
              }}
            >
              <input
                type="checkbox"
                checked={rotationExtension}
                onChange={(e) => setRotationExtension(e.target.checked)}
                style={{ marginRight: 8 }}
              />
              Extended
            </label>
          </div>

          {rotationExtension && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              {/* NEW DUE */}

              <input
                type="date"
                value={extensionData.new_due_date}
                onChange={(e) =>
                  setExtensionData({
                    ...extensionData,
                    new_due_date: e.target.value,
                  })
                }
                style={inputStyle}
              />

              {/* EXTRA INTEREST */}

              <input
                type="number"
                placeholder="Extra Interest"
                value={extensionData.extra_interest}
                onChange={(e) =>
                  setExtensionData({
                    ...extensionData,
                    extra_interest: e.target.value,
                  })
                }
                style={inputStyle}
              />

              {/* INTEREST PAID */}

              <label
                style={{
                  fontWeight: "bold",
                  color: "#9a3412",
                }}
              >
                <input
                  type="checkbox"
                  checked={extensionData.interest_paid}
                  onChange={(e) =>
                    setExtensionData({
                      ...extensionData,

                      interest_paid: e.target.checked,
                    })
                  }
                  style={{ marginRight: 8 }}
                />
                Last Interest Paid
              </label>
            </div>
          )}
        </div>
      )}

      {(completedNormal || completedRotation) && (
        <div
          style={{
            marginTop: 10,
            padding: 18,
            borderRadius: 16,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
          }}
        >
          <label
            style={{
              fontWeight: "bold",
              display: "block",
              marginBottom: 14,
              color: "#0f172a",
            }}
          >
            {form.transaction_type === "rotation"
              ? "Rotation Repayment History"
              : "Installment Payments"}
          </label>

          {form.transaction_type === "rotation" && (
            <div
              style={{
                marginBottom: 16,

                padding: 14,

                borderRadius: 14,

                background: "#eff6ff",

                border: "1px solid #bfdbfe",
              }}
            >
              <p
                style={{
                  margin: "4px 0",
                  fontWeight: "bold",
                }}
              >
                Principal: ₹
                {Number(form.principal_amount || 0).toLocaleString()}
              </p>

              <p
                style={{
                  margin: "4px 0",
                  fontWeight: "bold",
                }}
              >
                Interest: ₹{Number(form.base_interest || 0).toLocaleString()}
              </p>

              <p
                style={{
                  margin: "8px 0 0",
                  fontWeight: "bold",
                  color: "#2563eb",
                  fontSize: 17,
                }}
              >
                Total Payable: ₹
                {(
                  Number(form.principal_amount || 0) +
                  (rotationExtension
                    ? extensionData.interest_paid
                      ? // ✓ old interest replaced
                        Number(extensionData.extra_interest || 0)
                      : // ✓ old + new interest
                        Number(form.base_interest || 0) +
                        Number(extensionData.extra_interest || 0)
                    : // ✓ no extension
                      Number(form.base_interest || 0))
                ).toLocaleString()}
              </p>
            </div>
          )}

          {completedInstallments.map((inst, index) => (
            <div
              key={index}
              style={{
                display: "grid",

                gridTemplateColumns:
                  form.transaction_type === "rotation"
                    ? "1fr 1fr"
                    : "1fr 1fr auto",

                gap: 10,
                marginBottom: 12,
              }}
            >
              {/* AMOUNT */}

              <input
                type="number"
                placeholder={
                  form.transaction_type === "rotation"
                    ? "Final Paid Amount"
                    : "Amount"
                }
                value={inst.amount}
                onChange={(e) => {
                  const value = e.target.value;
                  setCompletedInstallments(prev => prev.map((row, i) => i === index ? { ...row, amount: value } : row));
                }}
                style={inputStyle}
              />

              {/* DATE */}

              <input
                type="date"
                value={inst.date}
                onChange={(e) => {
                  const value = e.target.value;
                  setCompletedInstallments(prev => prev.map((row, i) => i === index ? { ...row, date: value } : row));
                }}
                style={inputStyle}
              />

              {/* DELETE ONLY FOR NORMAL */}

              {form.transaction_type !== "rotation" && (
                <button
                  type="button"
                  onClick={() => {
                    setCompletedInstallments(prev => prev.filter((_, i) => i !== index));
                  }}
                  style={{
                    background: "#ef4444",
                    color: "white",
                    border: "none",
                    borderRadius: 10,
                    padding: "0 14px",
                    cursor: "pointer",
                    fontWeight: "bold",
                  }}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {completedNormal && (
            <button type="button" style={addBtn} onClick={() => setCompletedInstallments(prev => [...prev, { amount: "", date: "" }])}>
              + Add Installment
            </button>
          )}
        </div>
      )}

      {/* NOTES */}
      <div>
        <label>Notes</label>
        <br />
        <input
          name="notes"
          placeholder="Optional notes"
          value={form.notes}
          onChange={handleChange}
          style={inputStyle}
        />
      </div>

      {/* BUTTONS */}
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          gap: "10px",
          marginTop: "10px",
        }}
      >
        <button className="at-submit" type="submit" style={addBtn}>
          Add Transaction
        </button>

        <button
  type="button"
  onClick={() => {
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    refresh();
  }}
  className="at-close"
   style={closeBtn}
>
          Close
        </button>
      </div>
      {successModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(6px)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 9999,
          }}
        >
          <div
            style={{
              background: "white",
              padding: 30,
              borderRadius: 20,
              width: 400,
              textAlign: "center",
            }}
          >
            <div
              style={{
                fontSize: 60,
              }}
            >
              ✓
            </div>

            <h2>Transaction Added</h2>

            <p>Transaction saved successfully.</p>

            <button
              type="button"
              onClick={() => {
                if (!isCurrentSession(sessionToken, sessionId)) {
  return;
}

setSuccessModal(false);

refresh();
              }}
              style={{
                marginTop: 15,
                background: "#22c55e",
                color: "white",
                border: "none",
                padding: "12px 25px",
                borderRadius: 12,
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              Continue
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

export default AddTransaction;
