import { render, screen } from "@testing-library/react";
import App from "./App";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
});

test("renders VRinLoop branding", () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "VRinLoop" })
  ).toBeInTheDocument();
});

test("redirects unauthenticated users to login", async () => {
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Login" })
  ).toBeInTheDocument();

  expect(window.location.pathname).toBe("/login");
});

test("renders required login fields", () => {
  render(<App />);

  expect(
    screen.getByPlaceholderText("Email")
  ).toBeRequired();

  expect(
    screen.getByPlaceholderText("Password")
  ).toBeRequired();

  expect(
    screen.getByRole("button", { name: "Login" })
  ).toBeInTheDocument();
});

test("renders account registration link", () => {
  render(<App />);

  expect(
    screen.getByRole("link", { name: /create account/i })
  ).toHaveAttribute("href", "/signup");
});

test("renders password recovery link", () => {
  render(<App />);

  expect(
    screen.getByRole("link", { name: /forgot password/i })
  ).toHaveAttribute("href", "/forgot-password");
});

test("removes legacy financial cache on application load", () => {
  localStorage.setItem(
    "profileData",
    JSON.stringify({ sensitiveData: "test-data" })
  );

  render(<App />);

  expect(localStorage.getItem("profileData")).toBeNull();
});