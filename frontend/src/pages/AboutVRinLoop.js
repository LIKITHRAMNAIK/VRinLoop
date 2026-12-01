import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import logo from "../assets/vrinloop-logo.png";
import UserManual from "../components/UserManual";
import "../styles/aboutVRinLoop.css";

const links = [
  ["Portfolio", "https://likithramportfolio.netlify.app/", "◎"],
  ["GitHub", "https://github.com/LIKITHRAMNAIK", "⌘"],
  ["LinkedIn", "https://linkedin.com/in/likith-ram-naik", "in"],
  ["Email", "mailto:likithramnaik123@gmail.com", "✉"],
];
export default function AboutVRinLoop() {
  const navigate = useNavigate();
  const [showManual, setShowManual] = useState(false);
  return (
    <main className="vra-page">
      <div className="vra-shell">
        <header className="vra-top"><button type="button" className="vra-back" onClick={() => navigate("/")}>← Dashboard</button><span>ABOUT · VERSION 1.0</span></header>
        <section className="vra-hero">
          <img src={logo} alt="VRinLoop logo" />
          <div className="vra-eyebrow">PERSONAL FINANCE MANAGEMENT</div>
          <h1>VRinLoop</h1><p>Your Money. Your Loop. Your Control.</p>
        </section>
        <section className="vra-paper"><div className="vra-eyebrow">OUR PLATFORM</div><h2>About VRinLoop</h2><p>VRinLoop is a modern personal finance management platform designed to help users track transactions, manage loans, monitor repayments, analyze financial performance, and maintain complete control over their money.</p></section>
        <section className="vra-paper vra-guide"><div><div className="vra-eyebrow">THE OFFICIAL GUIDE</div><h2>User Manual</h2><p>Explore transaction workflows, financial calculations, reports and account management.</p></div><button type="button" className="vra-primary" aria-expanded={showManual} aria-controls="vra-manual" onClick={() => setShowManual(v => !v)}>{showManual ? "Hide User Manual −" : "View User Manual →"}</button></section>
        {showManual && <UserManual />}
        <section className="vra-founder"><div className="vra-founder-head"><div className="vra-monogram" aria-hidden="true">LR</div><div><div className="vra-eyebrow">THE MIND BEHIND VRINLOOP</div><h2>Likith Ram Naik</h2><p className="vra-role">Founder &amp; Developer</p></div></div><blockquote>“Building technology that simplifies personal finance and empowers individuals to take control of their money.”</blockquote><div className="vra-credentials"><div><span>PROFESSION</span><strong>Full Stack Developer</strong></div><div><span>EDUCATION</span><strong>B.Tech CSE - Full Stack Development</strong><p>Lovely Professional University</p></div></div><div className="vra-eyebrow">CONNECT WITH THE FOUNDER</div><div className="vra-links">{links.map(([name, href, symbol]) => <a key={name} href={href} target={name === "Email" ? undefined : "_blank"} rel="noopener noreferrer"><span aria-hidden="true">{symbol}</span><strong>{name}</strong><span aria-hidden="true">↗</span></a>)}</div><div className="vra-signature">FOUNDER · DEVELOPER · CREATOR OF VRINLOOP</div></section>
        <footer className="vra-footer"><strong>VRinLoop v1.0</strong><p>© 2026 VRinLoop. All Rights Reserved.</p></footer>
      </div>
    </main>
  );
}
