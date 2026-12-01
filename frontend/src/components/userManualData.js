const chapters = [
{title:"Getting Started",sections:[
["Create your account", "Open Signup, enter the requested account details and create your account. Return to Login and sign in with your registered email and password."],
["Navigation", "The Dashboard is your starting point. Open the menu for User Profiles, Loan Profiles, Export Statements, My Profile, Feedback, About VRinLoop and Logout. Use Dashboard to return to the main screen."],
["Before recording money", "VRinLoop records financial activity; it does not transfer money or collect payments from a bank. Use actual dates and amounts and check the direction before saving. Each account has its own records."]]},
{title:"Dashboard & Filters",sections:[
["Overview", "Review Incoming, Outgoing, Principal, Interest and Profit/Loss. These dashboard figures describe recorded outstanding positions, not your bank balance or realized investment return."],
["Calendar and reminders", "Review the calendar and due-date sections to identify upcoming payments and overdue records. A due date passing does not itself record a payment."],
["Find transactions", "Use Search by name and the status filters to locate pending, paid, extended or due transactions. Loan Payments has its own loan-status filter, including settled loans. Clear filters when you need the complete view."],
["Add a record", "Open Add Transaction, choose Normal, Rotation or Loan, fill in the relevant fields, check the dates and amounts, and submit. Review the resulting record before entering another payment."]]},
{title:"Normal Transactions",sections:[
["New Payment", "Choose Normal and New Payment. Enter Name, Type (Incoming or Outgoing), amount, Start Date, due date and optional Notes. Incoming represents money due to you; Outgoing represents money you owe."],
["Completed Payment", "Use Completed Payment for a historical record. Enter the original amount and actual installment amounts and dates. Use + Add Installment for additional entries and remove unwanted rows before submitting."],
["Record repayments", "Open the payment action on an active record. Choose Installment Payment for a partial repayment or Full Payment to clear the balance. Review the amount and confirm the appropriate action. Do not record the same payment twice."],
["Example", "A ₹10,000 incoming normal transaction with ₹4,000 already received has ₹6,000 outstanding. A further ₹2,000 payment leaves ₹4,000. Check the payment history to reconcile the total."]]},
{title:"Rotation Transactions",sections:[
["New Rotation", "Select Rotation and New Rotation. Enter the person's name, direction, Principal, Interest, start and due dates, and optional notes. Principal is the original amount; interest is the additional agreed amount."],
["Completed Rotation", "Select Completed Rotation for historical repayment information. Record the Final Paid Amount and its date under Rotation Repayment History. Include Extension Details when applicable."],
["Extend a rotation", "Use Extend on the active rotation, select the new due date, enter Extra Interest and specify whether previous interest was paid. Review the updated payable amount before confirming."],
["Interest calculation", "Without extensions, total payable = principal + base interest. If previous interest remains unpaid, extra interest is added. If previous interest was paid, the extension replaces the outstanding interest with the new interest. Example: ₹10,000 principal + ₹1,000 interest + ₹500 extra interest = ₹11,500 if unpaid; ₹10,500 remains if the old ₹1,000 was paid."],
["Early Payment", "Use Early Pay where offered, enter the agreed early-payment interest and review the final amount before confirmation. Do not assume that interest is automatically prorated by days."]]},
{title:"Loan Management & EMI",sections:[
["New Loan", "Choose Loan and New Loan. Enter Name, Loan Amount, Total Interest, Loan Duration (Months), Monthly EMI Amount and relevant dates. Loans in this application are recorded as outgoing principal with repayments received from the borrower."],
["Existing Loan", "Choose Existing Loan when repayments have already started. Enter the original loan terms, Already Paid EMIs and Last EMI Paid Date. Do not enter the original principal as only the remaining balance."],
["EMI payments", "Open Loan Profiles and select the person and loan. Review payment history, select the EMI payment action, specify the applicable payment information and any penalty received, review the confirmation and save. Verify the remaining EMI count and history."],
["Example", "A ₹1,00,000 loan with ₹20,000 interest, 12 months and ₹10,000 monthly EMI has ₹1,20,000 scheduled repayment. After five EMIs, ₹50,000 has been received and seven EMIs worth ₹70,000 remain. Penalties received are tracked separately."]]},
{title:"Loan Settlement",sections:[
["Close Loan", "Open the loan's history and choose Close Loan. Review the outstanding amount and previous payments. Use full outstanding repayment or enter a custom Settlement Amount (₹) when a different amount is agreed."],
["Review and confirm", "Enter a reason if appropriate. Review & Close Loan displays the settlement breakdown; Confirm & Close Loan finalizes it. Verify actual receipts, waived balance and profit/loss. A closed loan should not receive further EMI entries."],
["Example", "Using the previous example, ₹70,000 remains. If ₹60,000 is accepted as final settlement, ₹10,000 is waived. Total received is ₹50,000 + ₹60,000 = ₹1,10,000 before penalties. Realized profit is ₹10,000 against ₹1,00,000 principal. The waived ₹10,000 is not cash received."]]},
{title:"User Profiles",sections:[
["Find a person", "Open User Profiles and select a name. These profiles group transaction records by person within your own account; they are not separate login accounts."],
["Review history", "Open the relevant category and expand the available sections for active transactions, paid transactions, analytics and activity timeline. Review dates, amounts and status together. Use the person-specific view to reconcile repayments."]]},
{title:"Loan Profiles & Analytics",sections:[
["Loan Profiles", "Open Loan Profiles from the menu. Select a borrower to inspect their loans, payment progress, outstanding EMIs and payment history. On a phone, expand the person's card to see additional information."],
["Loan analytics", "Use the available loan analytics and financial summary views to review principal, receipts, remaining repayments and settled loan history. A settled loan may have a waived balance, so a closed status does not mean the original contractual amount was fully collected."]]},
{title:"Financial Calculations",sections:[
["Normal and rotation balances", "Normal outstanding = principal minus recorded paid amount, when positive. Active rotation payable = principal plus outstanding interest, accounting for extension interest and whether earlier interest was paid."],
["Dashboard convention", "Dashboard Incoming is the incoming non-loan outstanding total. Dashboard Outgoing is the outgoing non-loan outstanding total plus outstanding loan repayments. Profit/Loss = Incoming minus Outgoing. This is the application's dashboard convention, not realized loan profit."],
["Loan calculations", "Scheduled repayment reflects the EMI schedule. Actual receipts include recorded EMI payments, settlement receipts and penalties received. Outstanding repayments exclude waived balances after settlement. Realized loan profit/loss = actual receipts minus original principal; projected profit/loss also considers remaining expected receipts. These are record-based figures, not guaranteed returns."],
["Incomplete data", "If financial records cannot be validated, do not treat an incomplete total as a verified statement. Review the underlying loan terms and history before relying on the report."]]},
{title:"Export Statements",sections:[
["General reports", "Open Export Statements from the menu. Choose Export CSV for spreadsheet-compatible transaction data or Export PDF for a formatted transaction report. The Dashboard export uses the account's transaction data, not merely the currently visible filtered cards."],
["Loan reports", "Choose the separate loan-report option for loan-specific statements. Review repayment and settlement details in the exported document."],
["My Profile downloads", "My Profile includes Report Downloads with Download PDF and Download CSV. These controls may be unavailable until financial records are verified. Keep downloaded files private and check the totals against the application."]]},
{title:"Email Notifications",sections:[
["Scheduled messages", "The application has scheduled reminders for due today, due tomorrow, overdue and weekly upcoming payments, as well as monthly statements. Messages depend on eligible records and notification settings."],
["Payment updates", "Payment and settlement workflows can trigger email notifications. A saved transaction does not guarantee successful email delivery. Check your registered address and spam folder. Scheduled messages depend on server availability and email service delivery."]]},
{title:"My Profile",sections:[
["Account information", "Open My Profile and select Edit Profile. Update the available name, email, phone or profile photo fields. Review the changes and proceed to the confirmation."],
["OTP verification", "Choose Send OTP. Enter the six-digit code sent to your currently registered email and verify. The code is valid for ten minutes; resend becomes available after the cooldown. The registered-email OTP authorizes the change; it is not a separate verification of a newly entered email address."],
["After updating", "Wait for the updated profile to load and check your details. If a photo is missing, you may need to upload it again. Uploaded images are not a substitute for your own permanent backup."]]},
{title:"Account Recovery",sections:[
["Forgot password", "From Login, open Forgot Password and submit your registered email. Check your inbox for the recovery code. Follow the Verify OTP and Reset Password screens to set a new password."],
["Troubleshooting", "Use the latest valid code and wait for the resend cooldown. Recovery responses may not reveal whether an email is registered. Never share your password or OTP. Sign in again with the new password after resetting."]]},
{title:"Floating Calculator",sections:[
["Basic arithmetic", "Open the floating calculator where available. Use +, −, × and ÷ for arithmetic. The % key is a remainder operator: 10 % 3 = 1. To calculate 15 percent of 200, enter 200 × 15 ÷ 100 = 30."],
["EMI Calculator", "Enter principal, annual interest rate and duration in months. The tool estimates monthly EMI, total payment and interest using a monthly interest rate. Compare the estimate with your actual loan agreement."],
["Interest Calculator", "Enter principal and interest amount to calculate their sum. This tool adds the supplied interest amount; it does not independently determine the agreed interest rate or duration."]]},
{title:"Feedback Center",sections:[
["Send feedback", "Open Feedback. Enter a subject, select Bug Report, Feature Request, UI Improvement, Performance Issue or Other, and describe the issue or suggestion. Select a star rating and optionally attach a screenshot (JPEG, PNG or WebP). Submit and check for the success confirmation."],
["Useful reports", "Include the page, actions taken, expected result and actual result. Remove sensitive financial details, passwords and OTPs from screenshots. If submission fails, check the connection and displayed error before retrying."]]},
{title:"Security & Privacy",sections:[
["Account protection", "VRinLoop uses JWT authentication, protected routes, password hashing and OTP verification for sensitive account changes and recovery. Financial requests are scoped to the authenticated account. Private image requests require authorization."],
["Your responsibilities", "Use a unique password, keep recovery email access secure, never share tokens or OTPs, and use Logout on shared devices. Downloaded reports are outside the application's access controls. No security mechanism guarantees absolute protection."]]},
{title:"FAQs & Mobile Usage",sections:[
["Can I use my phone?", "Use the responsive web application in your mobile browser. Open the menu for navigation, expand compact cards as needed and scroll through transaction details. The manual also adapts to smaller screens."],
["Why is a loan under Outgoing?", "The Dashboard includes outstanding loan repayments under Outgoing by design. Use loan-specific analytics to evaluate actual receipts and loan profit separately."],
["Does paid or settled mean money was transferred?", "No. These statuses reflect records entered into VRinLoop. Confirm actual receipt or transfer independently."],
["What if a report or balance looks wrong?", "Check the original principal, direction, dates, payment history, extension interest, EMI counts and settlement details. Avoid duplicate entries. Report unresolved issues through Feedback."],
["What if the application is slow or email is missing?", "Check connectivity, allow the service to respond, and retry only after checking whether the previous action was saved. Email delivery and service availability are not guaranteed."]]},
];
export default chapters;
