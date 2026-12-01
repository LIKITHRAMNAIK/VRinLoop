import React from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Menu,
  X,
  UsersRound,
  WalletCards,
  FolderDown,
  CircleUserRound,
  MessageSquareText,
  Info,
  LogOut,
} from "lucide-react";

import usePrivateImage from "../utils/usePrivateImage";
import { logout, getSessionUser } from "../utils/session";
import "../styles/sidebar.css";

function Sidebar({ open, setOpen, onOpenExport }) {
  const navigate = useNavigate();
  const location = useLocation();

  const closeSidebarOnMobile = () => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setOpen(false);
    }
  };

  const user = getSessionUser();

  const privateProfileImage = usePrivateImage(
    user?.profile_image
  );

  const fallbackAvatar =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' +
      '<rect width="100" height="100" fill="#e2e8f0"/>' +
      '<circle cx="50" cy="35" r="18" fill="#64748b"/>' +
      '<path d="M18 100V85a32 32 0 0 1 64 0v15" fill="#64748b"/>' +
      "</svg>"
    );

  const menuItems = [
    {
      icon: UsersRound,
      label: "User Profiles",
      path: "/users",
    },
    {
      icon: WalletCards,
      label: "Loan Profiles",
      path: "/loan-users",
    },
    {
      icon: FolderDown,
      label: "Export Statements",
      action: "export",
    },
    {
      icon: CircleUserRound,
      label: "My Profile",
      path: "/my-profile",
    },
    {
      icon: MessageSquareText,
      label: "Feedback",
      path: "/feedback",
    },
    {
      icon: Info,
      label: "About VRinLoop",
      path: "/about",
    },
    {
      icon: LogOut,
      label: "Logout",
      action: "logout",
    },
  ];

  const handleLogout = () => {
    logout();
  };

  return (
    <>
      {/* MOBILE MENU BUTTON */}
      {!open && (
        <button
          type="button"
          className="mobile-sidebar-toggle vr-sidebar-toggle"
          onClick={() => setOpen(true)}
          aria-label="Open navigation menu"
          aria-expanded={open}
        >
          <Menu size={24} strokeWidth={2} aria-hidden="true" />
        </button>
      )}

      {/* DARK OVERLAY */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.35)",
            zIndex: 999,
          }}
        />
      )}

      {/* SIDEBAR */}
      <div
        className={`app-sidebar ${
          open ? "sidebar-open" : "sidebar-closed"
        }`}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: open ? 240 : 70,
          height: "100vh",
          transition: "0.3s",
          zIndex: 1000,
          display: "flex",
          flexDirection: "column",
          paddingTop: 15,
          overflow: "hidden",
          boxShadow: "2px 0 15px rgba(22,21,21,0.16)",
        }}
      >
        {/* TOP MENU BUTTON */}
        <div
          style={{
            display: "flex",
            justifyContent: open ? "space-between" : "center",
            alignItems: "center",
            padding: "0 15px",
            marginBottom: 25,
          }}
        >
          {open && (
            <h2 className="vr-sidebar-brand">VRinLoop</h2>
          )}

          <button
            type="button"
            className="vr-sidebar-toggle"
            onClick={() => setOpen(!open)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            title={open ? "Close menu" : "Open menu"}
          >
            {open ? (
              <X size={24} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Menu size={24} strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </div>

        {/* USER PROFILE */}
        <button
          type="button"
          className="vr-sidebar-profile"
          title="My Profile"
          aria-label="Open My Profile"
          onClick={() => {
            closeSidebarOnMobile();
            navigate("/my-profile");
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: open ? "0 14px" : "0",
            marginBottom: 24,
            justifyContent: open ? "flex-start" : "center",
          }}
        >
          <img
            src={privateProfileImage || fallbackAvatar}
            onError={(event) => {
              if (event.currentTarget.src !== fallbackAvatar) {
                event.currentTarget.src = fallbackAvatar;
              }
            }}
            alt="profile"
            style={{
              width: 52,
              height: 52,
              borderRadius: "50%",
              objectFit: "cover",
              border: "3px solid #09d858",
              boxShadow: "0 4px 10px rgba(0,0,0,0.2)",
            }}
          />

          {open && (
            <div className="vr-sidebar-profile-details">
              <div className="vr-sidebar-user-name">
                {user?.name || "User"}
              </div>

              <div className="vr-sidebar-user-email">
                {user?.email}
              </div>
            </div>
          )}
        </button>

        {/* MENU ITEMS */}
        <nav
          aria-label="Main navigation"
          className="vr-sidebar-navigation"
        >
          {menuItems.map((item) => {
            const Icon = item.icon;

            const isActive =
              !!item.path &&
              location.pathname === item.path;

            return (
              <button
                key={item.label}
                type="button"
                title={item.label}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                className={[
                  "vr-sidebar-item",
                  isActive ? "vr-sidebar-active" : "",
                  item.action === "logout"
                    ? "vr-sidebar-logout"
                    : "",
                ].join(" ")}
                onClick={() => {
                  closeSidebarOnMobile();

                  if (item.action === "export") {
                    onOpenExport();
                    return;
                  }

                  if (item.action === "logout") {
                    handleLogout();
                    return;
                  }

                  if (item.path) {
                    navigate(item.path);
                  }
                }}
              >
                <Icon
                  size={24}
                  strokeWidth={1.8}
                  className="vr-sidebar-icon"
                  aria-hidden="true"
                />

                {open && (
                  <span className="vr-sidebar-label">
                    {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
}

export default Sidebar;