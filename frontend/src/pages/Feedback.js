import React, { useState, useEffect } from "react";
import feedbackAPI from "../services/feedbackApi";
import "../styles/feedback.css";

import Sidebar from "../components/Sidebar";
import { useNavigate } from "react-router-dom";

import {
  getSessionUser,
  getToken,
  getSessionId,
  isCurrentSession,
} from "../utils/session";

export default function Feedback() {
  const [user] = useState(getSessionUser);

const [sessionToken] = useState(getToken);

const [sessionId] = useState(getSessionId);

  const navigate = useNavigate();

  const [successModal, setSuccessModal] = useState(false);

  const [rating, setRating] = useState(0);

  const [open, setOpen] = useState(false);

  const [subject, setSubject] = useState("");

  const [type, setType] = useState("Bug Report");

  const [message, setMessage] = useState("");

  const [image, setImage] = useState(null);

const [imagePreview, setImagePreview] = useState(null);

useEffect(() => {
  setImagePreview(null);

  if (
    !image ||
    !isCurrentSession(sessionToken, sessionId)
  ) {
    return;
  }

  const previewUrl = URL.createObjectURL(image);

  setImagePreview({
    file: image,
    url: previewUrl,
  });

  return () => {
    URL.revokeObjectURL(previewUrl);
  };
}, [image, sessionToken, sessionId]);

const selectedImagePreview =
  imagePreview?.file === image &&
  isCurrentSession(sessionToken, sessionId)
    ? imagePreview?.url || null
    : null;

  const submitFeedback = async () => {
  if (!isCurrentSession(sessionToken, sessionId)) {
    return;
  }

  try {
    const formData = new FormData();

    formData.append("subject", subject);
    formData.append("type", type);
    formData.append("message", message);
    formData.append("rating", rating);

    if (image) {
      formData.append("image", image);
    }

    await feedbackAPI.post("/submit", formData);

    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    setSuccessModal(true);

    setSubject("");
    setMessage("");
    setImage(null);

  } catch (error) {
    if (!isCurrentSession(sessionToken, sessionId)) {
      return;
    }

    alert(
      error.response?.data?.message ||
      "Failed to submit feedback"
    );
  }
};
if (!user || !isCurrentSession(sessionToken, sessionId)) {
  return null;
}
  return (
    <>
      <Sidebar open={open} setOpen={setOpen} />
      <main className="vr-feedback">
        <div className="vr-fb-shell">
          <button type="button" className="vr-fb-back" onClick={() => navigate("/")}>
            {"\u2190"} Dashboard
          </button>
          <header className="vr-fb-header">
            <span className="vr-fb-icon" aria-hidden="true">{ "\u2709" }</span>
            <div><h1>Feedback Center</h1><p>Help improve VRinLoop</p></div>
            <span className="vr-fb-tagline">Your Money. Your Loop. Your Control.</span>
          </header>
          <section className="vr-fb-card" aria-labelledby="vr-fb-title">
            <h2 id="vr-fb-title">Submit Feedback</h2>
            <p className="vr-fb-muted">Share your thoughts, report issues or suggest improvements.</p>
            <div className="vr-fb-grid">
              <div className="vr-fb-identity"><span>Name</span><strong>{user.name}</strong></div>
              <div className="vr-fb-identity"><span>Email</span><strong>{user.email}</strong></div>
              <div className="vr-fb-field">
                <label htmlFor="vr-fb-subject">Subject</label>
                <input id="vr-fb-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Enter a subject" />
              </div>
              <div className="vr-fb-field">
                <label htmlFor="vr-fb-type">Feedback Type</label>
                <select id="vr-fb-type" value={type} onChange={(e) => setType(e.target.value)}>
                  <option>Bug Report</option>
                  <option>Feature Request</option>
                  <option>UI Improvement</option>
                  <option>Performance Issue</option>
                  <option>Other</option>
                </select>
              </div>
              <div className="vr-fb-field vr-fb-wide">
                <label htmlFor="vr-fb-message">Message</label>
                <textarea id="vr-fb-message" rows={6} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe your feedback in detail..." />
              </div>
              <section className="vr-fb-panel" aria-label="Rating">
                <h3>Rating</h3>
                <div className="vr-fb-stars">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button type="button" key={star} aria-label={`${star} out of 5 stars`} aria-pressed={rating === star} className={star <= rating ? "vr-fb-star selected" : "vr-fb-star"} onClick={() => setRating(star)}>{star <= rating ? "\u2605" : "\u2606"}</button>
                  ))}
                </div>
                <p className="vr-fb-muted">{rating > 0 ? `${rating}/5 Stars` : "Select Rating"}</p>
              </section>
              <section className="vr-fb-panel">
                <h3>Screenshot (Optional)</h3>
                <label className="vr-fb-upload">
                  <span aria-hidden="true" className="vr-fb-upload-icon">{"\u2191"}</span>
                  <strong>Upload Screenshot</strong>
                  <span>PNG, JPG, JPEG, WEBP</span>
                  {image && <strong className="vr-fb-filename">{image.name}</strong>}
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setImage(e.target.files[0])} />
                </label>
                {selectedImagePreview && <img className="vr-fb-preview" src={selectedImagePreview} alt="preview" />}
              </section>
            </div>
            <button type="button" className="vr-fb-primary vr-fb-submit" onClick={submitFeedback}>Submit Feedback</button>
          </section>
        </div>
        {successModal && (
          <div className="vr-fb-overlay">
            <section className="vr-fb-dialog" role="dialog" aria-modal="true" aria-labelledby="vr-fb-success">
              <span className="vr-fb-success-icon" aria-hidden="true">{"\u2713"}</span>
              <h2 id="vr-fb-success">Feedback Submitted</h2>
              <p>Thank you for helping improve VRinLoop.</p>
              <div className="vr-fb-actions">
                <button type="button" className="vr-fb-back" onClick={() => setSuccessModal(false)}>Close</button>
                <button type="button" className="vr-fb-primary" onClick={() => navigate("/")}>Dashboard</button>
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
