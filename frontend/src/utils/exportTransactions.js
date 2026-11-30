import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  createCSV,
  getLoanExportData,
} from "./loanExport";

const downloadCSVBlob = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);

  let link = null;

  try {
    link = document.createElement("a");

    link.href = url;
    link.download = filename;
    link.style.display = "none";

    document.body.appendChild(link);

    link.click();
  } finally {
    if (link) {
      link.remove();
    }

    window.setTimeout(() => {
      window.URL.revokeObjectURL(url);
    }, 1000);
  }
};

const buildLoanCSVRows = (loans) => {
  const { summary, records } = getLoanExportData(loans);

  const rows = [
    ["VRinLoop Loan Statement Report"],
    ["Generated On", new Date().toLocaleDateString("en-GB")],
    ["Currency", "INR"],
    [],
    ["PORTFOLIO SUMMARY"],
    ["Metric", "Value"],
    ["Total Loans", summary.totalLoans],
    ["Active Loans", summary.activeLoans],
    ["Completed Loans", summary.completedLoans],
    ["Settled Loans", summary.settledLoans],
    ["Principal", summary.principal],
    ["Scheduled Repayment", summary.scheduledRepayment],
    ["Completed EMIs", summary.completedEmis],
    ["Remaining EMIs", summary.remainingEmis],
    ["Cancelled EMIs", summary.cancelledEmis],
    ["EMI Receipts", summary.emiPaidAmount],
    ["Penalty Receipts", summary.penaltyPaidAmount],
    ["Settlement Receipts", summary.settlementAmount],
    ["Waived Amount", summary.waivedAmount],
    ["Actual Total Received", summary.actualReceived],
    ["Outstanding Balance", summary.outstandingAmount],
    ["Net Cash Position", summary.netCashPosition],
    ["Realized Profit/Loss", summary.realizedProfitLoss],
    ["Projected Profit/Loss", summary.projectedProfitLoss],
    [],
  ];

  records.forEach((loan) => {
    rows.push(
      ["LOAN DETAILS"],
      ["Transaction ID", loan.transactionId],
      ["Name", loan.personName],
      ["Status", loan.status],
      ["Principal", loan.principal],
      ["Original Interest", loan.interest],
      ["Contractual Repayment", loan.contractualRepayment],
      ["Scheduled Repayment", loan.scheduledRepayment],
      ["Original Duration", loan.duration],
      ["Monthly EMI", loan.emiAmount],
      ["Start Date", loan.startDate],
      ["Next Due Date", loan.dueDate],
      ["Completed EMIs", loan.completedEmis],
      ["Remaining EMIs", loan.remainingEmis],
      ["Cancelled EMIs", loan.cancelledEmis],
      ["EMI Receipts", loan.emiPaidAmount],
      ["Penalty Receipts", loan.penaltyPaidAmount],
      ["Settlement Amount", loan.settlementAmount],
      ["Waived Amount", loan.waivedAmount],
      ["Actual Total Received", loan.actualReceived],
      ["Outstanding Balance", loan.outstandingAmount],
      ["Net Cash Position", loan.netCashPosition],
      ["Final Profit/Loss", loan.finalProfitLoss],
      ["Projected Profit/Loss", loan.projectedProfitLoss],
      [],
      ["EMI PAYMENT HISTORY"],
      ["EMI No.", "Amount", "Penalty", "Paid Date", "Status", "Late Days"]
    );

    loan.history.forEach((emi) => {
      rows.push([
        emi.monthNumber,
        emi.amount,
        emi.penaltyAmount,
        emi.paidDate,
        emi.status,
        emi.lateDays,
      ]);
    });

    if (loan.isSettled) {
      rows.push(
        [],
        ["SETTLEMENT RECORD"],
        ["Settlement Date", loan.settlementDate],
        ["Amount Received", loan.settlementAmount],
        ["Waived Amount", loan.waivedAmount],
        ["Cancelled EMIs", loan.cancelledEmis],
        ["Reason", loan.settlementReason],
        ["Outstanding Balance", loan.outstandingAmount]
      );
    }

    rows.push([], []);
  });

    return rows;
};

export const exportLoanCSV = (
  loans,
  filename = "loan-statements.csv"
) => {
  const rows = buildLoanCSVRows(loans);

  const blob = new Blob(
    ["\uFEFF", createCSV(rows)],
    { type: "text/csv;charset=utf-8;" }
  );

  downloadCSVBlob(blob, filename);
};

export const exportLoanPDF = (
  loans,
  filename = "loan-statements.pdf"
) => {
  const doc = new jsPDF("landscape");

  exportLoanPDFToDocument(doc, loans);

  addReportPageNumbers(doc);
  doc.save(filename);
};

// Shared rows for CSV and PDF. History rows are details, not additional totals.
export const getGeneralExportSections = (transactions, type = "all") => {
  if (!Array.isArray(transactions) || !["all", "normal", "rotation", "loan"].includes(type)) throw new Error("Invalid export input");
  const selected = transactions.filter(tx => type === "all" || tx.transaction_type === type);
  if (selected.some(tx => !["normal", "rotation", "loan"].includes(tx.transaction_type))) throw new Error("Unknown transaction category");
  const loans = selected.filter(tx => tx.transaction_type === "loan");
  const date = value => value ? new Date(value).toLocaleDateString("en-GB") : "-";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const sections = [];
  const paise = value => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.round(value * 100) / 100 !== value) throw new Error("Invalid payment history amount");
    return Math.round(value * 100);
  };
  for (const category of ["normal", "rotation"]) {
    if (type !== "all" && type !== category) continue;
    const normal = category === "normal";
    const columns = normal
      ? ["Name", "Type", "Stage", "Principal", "Start", "Due", "Interest", "Total", "Paid", "Balance", "Paid Date", "Installments", "Status"]
      : ["Name", "Type", "Stage", "Principal", "Start", "Due", "Extended Date", "Interest", "Total", "Paid", "Balance", "Paid Date", "Status"];
    const rows = [];
    for (const tx of selected.filter(tx => tx.transaction_type === category)) {
      const { paid, outstanding } = getProfileNonLoanAmounts(tx);
      const principal = tx.principal_amount;
      const closed = tx.status === "paid";
      const due = !normal && closed ? tx.final_due_date || tx.due_date : tx.due_date;
      const dueDay = new Date(due); dueDay.setHours(0, 0, 0, 0);
      const status = !closed && due && dueDay < today ? "OVERDUE" : tx.status.toUpperCase();
      const name = `${tx.person_name} - ${normal ? "Normal" : "Rotation"}`;
      if (normal) {
        const installments = (tx.installments || []).filter(inst => paise(inst.amount) > 0);
        rows.push([name, tx.type, "Summary", principal, date(tx.start_date), date(due), 0, principal, paid, outstanding, date(tx.paid_date), installments.length, status]);
        let running = 0;
        installments.forEach((inst, i) => {
          running += paise(inst.amount);
          if (!Number.isSafeInteger(running)) throw new Error("Payment history exceeds safe range");
          rows.push(["", "", `Payment ${i + 1}`, "", "", "", "", "", inst.amount, Math.max(paise(principal) - running, 0) / 100, date(inst.date), "", running >= paise(principal) ? "PAID" : "PARTIAL"]);
        });
      } else {
        const extensions = closed ? tx.final_extensions || tx.extensions || [] : tx.extensions || [];
        const total = closed ? paid : outstanding;
        const interest = closed ? tx.final_interest : (paise(total) - paise(principal)) / 100;
        rows.push([name, tx.type, "Summary", principal, date(tx.start_date), date(due), date(extensions[extensions.length - 1]?.new_due_date), interest, total, paid, outstanding, date(tx.paid_date), status]);
        let running = paise(tx.base_interest ?? 0);
        extensions.forEach((ext, i) => {
          const extra = paise(ext.extra_interest ?? 0);
          running = ext.interest_paid === true ? extra : running + extra;
          const extensionTotal = paise(principal) + running;
          if (!Number.isSafeInteger(extensionTotal)) throw new Error("Extension history exceeds safe range");
          rows.push(["", "", `Extension ${i + 1}`, "", "", "", date(ext.new_due_date), extra / 100, extensionTotal / 100, "", "", "", ext.interest_paid === true ? "INTEREST PAID" : "INTEREST PENDING"]);
        });
      }
    }
    sections.push({ title: normal ? "NORMAL PAYMENTS" : "ROTATION PAYMENTS", columns, rows });
  }
  return { sections, loans };
};
const generalExportNote = "INR. Summary rows show recorded payments; history rows are details, not additional totals. Historical rotation interest payments without recorded amounts are excluded.";
export const exportTransactionsCSV = (transactions, type = "all", filename = `${type}-transactions.csv`) => {
  const { sections, loans } = getGeneralExportSections(transactions, type);
  if (type === "loan") return exportLoanCSV(loans, filename);
  const rows = [[generalExportNote]];
  sections.forEach(section => rows.push([], [section.title], section.columns, ...section.rows));
  if (loans.length) rows.push([], ...buildLoanCSVRows(loans));
  downloadCSVBlob(new Blob(["\uFEFF", createCSV(rows)], {type: "text/csv;charset=utf-8;"}), filename);
};
export const exportTransactionsPDF = (transactions, type = "all", filename = `${type}-transactions.pdf`) => {
  const { sections, loans } = getGeneralExportSections(transactions, type);
  if (type === "loan") return exportLoanPDF(loans, filename);
  if (loans.length) getLoanExportData(loans);
  const doc = new jsPDF("landscape");
  doc.setFontSize(16);
  doc.text("VRinLoop Transaction Report", 14, 18);
  doc.setFontSize(9);
  doc.text(doc.splitTextToSize(generalExportNote, 265), 14, 25);
  sections.forEach((section, i) => {
    let y = i === 0 ? 36 : doc.lastAutoTable.finalY + 6;
    if (y + 25 > doc.internal.pageSize.getHeight() - 14) { doc.addPage(); y = 14; }
    autoTable(doc, {
      startY: y, theme: "grid", margin: {top:14,bottom:14,left:14,right:14},
      head: [[{content:section.title,colSpan:13}], section.columns],
      body: section.rows.length ? section.rows : [[{content:"No records",colSpan:13}]],
      styles:{fontSize:8,cellPadding:1.5,overflow:"linebreak"},
      headStyles:{fillColor:[36,48,65]}, rowPageBreak:"avoid",
    });
  });
  if (loans.length) { doc.addPage(); exportLoanPDFToDocument(doc, loans); }
  addReportPageNumbers(doc);
  doc.save(filename);
};
export const getProfileNonLoanAmounts = (tx) => {
  const money = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.round(value * 100) / 100 !== value) throw new Error("Invalid financial amount");
    return Math.round(value * 100);
  };
  const principal = money(tx.principal_amount);
  if (!["incoming", "outgoing"].includes(tx.type)) throw new Error("Invalid transaction direction");
  if (!["pending", "paid", "extended", "overdue"].includes(tx.status)) throw new Error("Invalid transaction status");
  if (tx.transaction_type === "normal") {
    const paid = money(tx.paid_amount ?? 0);
    if (tx.status === "paid" && paid < principal) throw new Error("Incomplete normal payment record");
    return { paid: paid / 100, outstanding: Math.max(0, principal - paid) / 100 };
  }
  if (tx.transaction_type !== "rotation") throw new Error("Unknown transaction type");
  let interest = money(tx.base_interest ?? 0);
  for (const ext of tx.extensions || []) {
    const extra = money(ext.extra_interest ?? 0);
    interest = ext.interest_paid === true ? extra : interest + extra;
  }
  const total = principal + interest;
  if (!Number.isSafeInteger(total)) throw new Error("Financial amount exceeds safe range");
  if (tx.status === "paid") {
    if (tx.final_total == null || tx.final_total === 0) throw new Error("Missing completed rotation snapshot");
    const final = money(tx.final_total);
    if (final !== principal + money(tx.final_interest)) throw new Error("Inconsistent rotation snapshot");
    return { paid: final / 100, outstanding: 0 };
  }
  return { paid: 0, outstanding: total / 100 };
};

const profileReportRows = ({ stats, transactions }) => {
  if (!stats.financialSummaryComplete || !Array.isArray(transactions) || transactions.length !== stats.transactions) throw new Error("Financial records are incomplete");
  const loans = transactions.filter(tx => tx.transaction_type === "loan");
  getLoanExportData(loans);
  const summary = [
    ["Total users", stats.users], ["Transactions", stats.transactions],
    ["Outstanding incoming", stats.incoming], ["Outstanding outgoing", stats.outgoing],
    ["Recorded incoming", stats.paidIncoming], ["Recorded outgoing", stats.paidOutgoing],
    ["Net outstanding balance", stats.activeBalance], ["Recorded net cash position", stats.totalProfit],
    ["Overdue or paid late", stats.overdue], ["Total loans", stats.totalLoans],
    ["Active loans", stats.pendingLoans], ["Completed loans", stats.completedLoans], ["Settled loans", stats.settledLoans],
  ];
  if (summary.some(([,value]) => !Number.isFinite(value))) throw new Error("Invalid report totals");
  const details = transactions.filter(tx => tx.transaction_type !== "loan").map(tx => {
    const amounts = getProfileNonLoanAmounts(tx);
    return [tx.person_name, tx.transaction_type, tx.type, tx.status, tx.principal_amount, amounts.paid, amounts.outstanding];
  });
  return { summary, details, loans };
};
const profileColumns = ["Name", "Category", "Direction", "Status", "Principal (INR)", "Recorded payment (INR)", "Outstanding (INR)"];
const profileNote = "Recorded amounts exclude separately unrecorded historical rotation interest and non-loan initial cash flows. Net cash position is not total profit or a bank balance.";

export const exportProfileCSV = (input) => {
  const { summary, details, loans } = profileReportRows(input);
  const rows = [["VRinLoop Financial Report"], ["Currency", "INR"], ["Generated", new Date().toLocaleDateString("en-GB")], [profileNote], [], ["Metric", "Value"], ...summary, [], profileColumns, ...details, [], ...buildLoanCSVRows(loans)];
  downloadCSVBlob(new Blob(["\uFEFF", createCSV(rows)], {type: "text/csv;charset=utf-8;"}), "VRinLoop-Financial-Report.csv");
};

// Compact PDF-only layout helpers. CSV and financial calculations are unchanged.
const pairMetrics = (rows) => {
  const result = [];
  for (let i = 0; i < rows.length; i += 2) {
    result.push([...rows[i], ...(rows[i + 1] || ["", ""])]);
  }
  return result;
};
const addReportPageNumbers = (doc) => {
  const count = doc.getNumberOfPages();
  for (let page = 1; page <= count; page += 1) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(90, 100, 115);
    doc.text(`VRinLoop | Page ${page} of ${count}`, doc.internal.pageSize.getWidth() - 14,
      doc.internal.pageSize.getHeight() - 6, { align: "right" });
  }
};

export const exportProfilePDF = (input) => {
  const { summary, details, loans } = profileReportRows(input);
  const doc = new jsPDF("landscape");
  doc.setFontSize(20);
  doc.text("VRinLoop Financial Report", 14, 20);
  doc.setFontSize(10);
  doc.text(`Currency: INR | Generated: ${new Date().toLocaleDateString("en-GB")}`, 14, 28);
  doc.text(doc.splitTextToSize(profileNote, 265), 14, 35);
  const options = {theme: "grid", margin: {left:14,right:14,top:14,bottom:14}, headStyles: {fillColor:[36,48,65]}, styles:{fontSize:9,overflow:"linebreak"}};
  const fmt = value => value.toLocaleString("en-IN", {maximumFractionDigits:2});
  autoTable(doc, {...options, startY:48, head:[["Metric", "Value", "Metric", "Value"]], body:pairMetrics(summary.map(([label,value])=>[label,fmt(value)])), styles:{...options.styles,cellPadding:1.5}});
  autoTable(doc, {...options, startY:doc.lastAutoTable.finalY + 6, head:[profileColumns], body:details.map(row=>row.map(value=>typeof value === "number" ? fmt(value) : value))});
  if (loans.length) { doc.addPage(); exportLoanPDFToDocument(doc, loans); }
  addReportPageNumbers(doc);
  doc.save("VRinLoop-Financial-Report.pdf");
};

const exportLoanPDFToDocument = (doc, loans) => {
  const { summary, records } = getLoanExportData(loans);
  const money = (value) => value == null
    ? "Not applicable"
    : `Rs. ${value.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

  const table = (title, body, startY, color = [36, 48, 65], paired = true) => {
    autoTable(doc, {
      startY,
      theme: "grid",
      margin: { top: 14, bottom: 14, left: 14, right: 14 },
      head: [[{ content: title, colSpan: paired ? 4 : 2 }]],
      body: paired ? pairMetrics(body) : body,
      columnStyles: paired ? {0:{cellWidth:54},1:{cellWidth:80.5},2:{cellWidth:54},3:{cellWidth:80.5}} : {0:{cellWidth:60},1:{cellWidth:209}},
      rowPageBreak: "avoid",
      styles: { fontSize: 9, cellPadding: 1.4, overflow: "linebreak" },
      headStyles: { fillColor: color, textColor: [255, 255, 255] },
    });
  };
  const nextY = () => {
    const y = doc.lastAutoTable.finalY + 5;
    if (y + 24 > doc.internal.pageSize.getHeight() - 14) {
      doc.addPage();
      return 14;
    }
    return y;
  };
  const heading = (title) => {
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(18);
    doc.text(title, 14, 18);
  };
  heading("VRinLoop Loan Statement Report");
  doc.setFontSize(10);
  doc.text(`Generated: ${new Date().toLocaleDateString("en-GB")}`, 14, 26);
  table("Portfolio Summary", [
    ["Total Loans", summary.totalLoans],
    ["Active Loans", summary.activeLoans],
    ["Completed Loans", summary.completedLoans],
    ["Settled Loans", summary.settledLoans],
    ["Total Principal", money(summary.principal)],
    ["Contractual Repayment", money(summary.contractualRepayment)],
    ["Scheduled Repayment", money(summary.scheduledRepayment)],
    ["Completed EMIs", summary.completedEmis],
    ["Remaining EMIs", summary.remainingEmis],
    ["Cancelled EMIs", summary.cancelledEmis],
    ["EMI Receipts", money(summary.emiPaidAmount)],
    ["Penalty Receipts", money(summary.penaltyPaidAmount)],
    ["Settlement Receipts", money(summary.settlementAmount)],
    ["Waived Amount", money(summary.waivedAmount)],
    ["Actual Total Received", money(summary.actualReceived)],
    ["Outstanding Balance", money(summary.outstandingAmount)],
    ["Net Cash Position", money(summary.netCashPosition)],
    ["Realized Profit/Loss", money(summary.realizedProfitLoss)],
    ["Projected Profit/Loss", money(summary.projectedProfitLoss)],
  ], 34);

  records.forEach((loan) => {
    const startY = nextY();
    // Keep the account identifier and first rows together; long histories may continue.
    const accountY = startY + 65 > doc.internal.pageSize.getHeight() - 14
      ? (doc.addPage(), 14) : startY;
    table(`Loan Account Statement | ${loan.personName} | ${loan.transactionId}`, [
      ["Name", loan.personName],
      ["Transaction ID", loan.transactionId],
      ["Status", loan.status],
      ["Principal", money(loan.principal)],
      ["Original Interest", money(loan.interest)],
      ["Contractual Repayment", money(loan.contractualRepayment)],
      ["Scheduled Repayment", money(loan.scheduledRepayment)],
      ["Original Duration", `${loan.duration} Months`],
      ["Monthly EMI", money(loan.emiAmount)],
      ["Start Date", loan.startDate],
      ["Next Due Date", loan.dueDate || "Not applicable"],
      ["Completed EMIs", loan.completedEmis],
      ["Remaining EMIs", loan.remainingEmis],
      ["Cancelled EMIs", loan.cancelledEmis],
    ], accountY);
    table(`Financial Summary | ${loan.transactionId}`, [
      ["EMI Receipts", money(loan.emiPaidAmount)],
      ["Penalty Receipts", money(loan.penaltyPaidAmount)],
      ["Settlement Received", money(loan.settlementAmount)],
      ["Waived Amount", money(loan.waivedAmount)],
      ["Actual Total Received", money(loan.actualReceived)],
      ["Outstanding Balance", money(loan.outstandingAmount)],
      ["Net Cash Position", money(loan.netCashPosition)],
      ["Final Profit/Loss", money(loan.finalProfitLoss)],
      ["Projected Profit/Loss", money(loan.projectedProfitLoss)],
    ], nextY());
    if (loan.isSettled) {
      table(`Settlement Record | ${loan.transactionId}`, [
        ["Settlement Date", loan.settlementDate],
        ["Amount Received", money(loan.settlementAmount)],
        ["Waived Amount", money(loan.waivedAmount)],
        ["Cancelled EMIs", loan.cancelledEmis],
        ["Reason", loan.settlementReason || "Not provided"],
        ["Outstanding Balance", money(loan.outstandingAmount)],
        ["Status", "Settled - No further EMI payments"],
      ], nextY(), [36, 48, 65], false);
    }
    autoTable(doc, {
      startY: nextY(),
      theme: "grid",
      margin: { top: 14, bottom: 14, left: 14, right: 14 },
      head: [[{content: `EMI History | ${loan.personName} | ${loan.transactionId}`, colSpan: 6}], ["EMI No.", "Amount", "Penalty", "Paid Date", "Status", "Late Days"]],
      body: loan.history.length ? loan.history.map((emi) => [
        emi.monthNumber, money(emi.amount), money(emi.penaltyAmount),
        emi.paidDate, String(emi.status || "").toUpperCase(), emi.lateDays,
      ]) : [["-", "-", "-", "-", "No EMI payments recorded", "-"]],
      rowPageBreak: "avoid",
      styles: { fontSize: 9, cellPadding: 1.4, overflow: "linebreak" },
      headStyles: { fillColor: [36, 48, 65], textColor: [255, 255, 255] },
    });
  });
};
