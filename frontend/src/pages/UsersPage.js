import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import API from "../services/api";
import AddTransaction from "../components/AddTransaction";
import { formatCurrency } from "../utils/format";
import "../styles/usersProfile.css";

function UsersPage() {
  const [users, setUsers] = useState([]);
  const [openForm, setOpenForm] = useState(false);

  const navigate = useNavigate();
  const [expandedUsers, setExpandedUsers] = useState(() => new Set());

  const toggleUser = (name) => {
    setExpandedUsers((previous) => {
      const next = new Set(previous);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  useEffect(() => {
    API.get("/")
      .then((res) => {
        const data = res.data;

        const grouped = {};

        data.forEach((tx) => {
          const name = tx.person_name;

          if (!grouped[name]) {
            grouped[name] = {
              name,
              total: 0,
              upcoming: 0,
              overdue: 0,
              paid: 0,

              incoming: 0,
              outgoing: 0,

              netIncoming: 0,
              netOutgoing: 0,
            };
          }

          grouped[name].total++;

          const due = new Date(tx.due_date);

          const today = new Date();

          due.setHours(0, 0, 0, 0);

          today.setHours(0, 0, 0, 0);

          const isLatePaid =
            tx.status === "paid" &&
            tx.paid_date &&
            new Date(tx.paid_date) > due;

          if (tx.status === "paid") {
            grouped[name].paid++;

            // include paid overdue history
            if (isLatePaid) {
              grouped[name].overdue++;
            }
          } else if (due < today) {
            grouped[name].overdue++;
          } else {
            grouped[name].upcoming++;
          }

          // NORMAL
          if (tx.transaction_type === "normal") {
            const paid = tx.paid_amount || 0;

            // ACTIVE
            const remaining = tx.principal_amount - paid;

            if (tx.status !== "paid") {
              if (tx.type === "incoming") {
                grouped[name].incoming += remaining;
              } else {
                grouped[name].outgoing += remaining;
              }
            }

            // NET
            if (paid > 0) {
              if (tx.type === "incoming") {
                grouped[name].netIncoming += paid;
              } else {
                grouped[name].netOutgoing += paid;
              }
            }
          }

          // ROTATION
else if (tx.transaction_type === "rotation") {
            let interest = tx.base_interest;

            tx.extensions?.forEach((ext) => {
              interest += ext.extra_interest;
            });

            const total = tx.principal_amount + interest;

            // ACTIVE
            if (tx.status !== "paid") {
              if (tx.type === "incoming") {
                grouped[name].incoming += total;
              } else {
                grouped[name].outgoing += total;
              }
            }

            // NET
            if (tx.status === "paid") {
              if (tx.type === "incoming") {
                grouped[name].netIncoming += total;
              } else {
                grouped[name].netOutgoing += total;
              }
            }
          }
        });

        setUsers(Object.values(grouped));
      })
      .catch((err) => console.log(err));
  }, []);

  return (
    <main className="up-page">
      <nav className="up-nav" aria-label="Profile navigation">
        <button type="button" onClick={() => navigate("/")}>Dashboard</button>
        <button type="button" onClick={() => navigate("/my-profile")}>My Profile</button>
        <button type="button" className="up-primary" onClick={() => setOpenForm(true)}>+ Add Transaction</button>
      </nav>
      <header className="up-heading">
        <h1>User Profiles</h1>
        <p>Manage users and financial records</p>
      </header>
      {openForm && (
        <div className="up-overlay" onClick={() => setOpenForm(false)}>
          <div className="up-dialog" onClick={(e) => e.stopPropagation()}>
            <AddTransaction refresh={() => { window.location.reload(); }} />
          </div>
        </div>
      )}
      <div className="up-grid">
        {users.map((user, index) => {
          const net = user.netIncoming + user.netOutgoing;
          const expanded = expandedUsers.has(user.name);
          const contentId = `up-card-content-${index}`;
          const openProfile = () => navigate(`/profile/${user.name}`);
          return (
            <article key={user.name} className={`up-card ${expanded ? "up-expanded" : ""}`}>
              <button type="button" className="up-mobile-toggle" onClick={() => toggleUser(user.name)} aria-expanded={expanded} aria-controls={contentId}>
                <span className="up-avatar" aria-hidden="true">{user.name.charAt(0)}</span>
                <span className="up-name">{user.name}</span>
                <span className="up-arrow" aria-hidden="true">{expanded ? "▲" : "▼"}</span>
              </button>
              <button type="button" className="up-desktop-heading" onClick={openProfile}>
                <span className="up-avatar" aria-hidden="true">{user.name.charAt(0)}</span>
                <span className="up-identity"><strong className="up-name">{user.name}</strong><small>Financial profile</small></span>
                <span aria-hidden="true">›</span>
              </button>
              <div id={contentId} className="up-content">
                <div className="up-metrics">
                  {[["Total Payments", user.total, "total"], ["Upcoming", user.upcoming, "upcoming"], ["Overdue", user.overdue, "overdue"], ["Paid", user.paid, "paid"]].map(([label, value, tone]) => (
                    <div className={`up-metric up-${tone}`} key={label}><span>{label}</span><strong>{value}</strong></div>
                  ))}
                </div>
                <div className="up-money">
                  <div className="up-metric up-incoming"><span>Incoming</span><strong>{formatCurrency(user.incoming)}</strong></div>
                  <div className="up-metric up-outgoing"><span>Outgoing</span><strong>{formatCurrency(user.outgoing)}</strong></div>
                </div>
                <div className="up-net"><span>Net</span><strong>{formatCurrency(net)}</strong></div>
                <button type="button" className="up-view" onClick={openProfile}>View User Profile <span aria-hidden="true">→</span></button>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

export default UsersPage;
