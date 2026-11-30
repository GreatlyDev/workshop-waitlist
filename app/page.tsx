"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Workshop = {
  capacity: number;
  confirmed: number;
  waiting: number;
  registration: { status: "confirmed" | "waitlisted"; position: number | null } | null;
};

const steps = [
  ["Build", "Package a small web app for deployment."],
  ["Test", "Run the checks that tell you a change is ready to ship."],
  ["Deploy", "Release the app and check that it responds online."],
] as const;

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="Benchwork home">
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
      Benchwork
    </a>
  );
}

function KeycapArtwork() {
  return (
    <div className="artwork" aria-hidden="true">
      <div className="keybed">
        <div className="keycap key-build"><span><b>⌘</b>build</span></div>
        <div className="keycap key-test"><span><b>✓</b>test</span></div>
        <div className="keycap key-ship"><span><b>↵</b>ship</span></div>
      </div>
    </div>
  );
}

function Registration() {
  const [workshop, setWorkshop] = useState<Workshop | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const currentRequest = useRef<AbortController | null>(null);
  const mutating = useRef(false);

  const request = useCallback(async (method: "GET" | "POST" | "DELETE") => {
    if (mutating.current) return;
    if (method === "GET" && currentRequest.current) return;
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    if (method !== "GET") {
      mutating.current = true;
      setBusy(true);
      setNotice("");
    }
    try {
      const result = await fetch("/api/workshop", {
        method,
        cache: "no-store",
        signal: controller.signal,
      });
      if (!result.ok) throw new Error("Request failed");
      const next: Workshop = await result.json();
      if (controller.signal.aborted) return;
      setWorkshop(next);
      setError("");
      if (method === "DELETE") setNotice("Your registration has been canceled.");
    } catch {
      if (!controller.signal.aborted) {
        setError(method === "GET"
          ? "We couldn’t check availability. Please try again."
          : "We couldn’t confirm that change. Refresh to see your registration.");
      }
    } finally {
      if (currentRequest.current === controller) {
        currentRequest.current = null;
        mutating.current = false;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void request("GET");
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      currentRequest.current?.abort();
      currentRequest.current = null;
      mutating.current = false;
    };
  }, [request]);

  const available = workshop ? Math.max(0, workshop.capacity - workshop.confirmed) : null;
  const registration = workshop?.registration;
  let action = "Reserve a seat";
  if (available === 0) action = "Join the waitlist";
  if (registration?.status === "waitlisted") action = "Leave the waitlist";
  if (registration?.status === "confirmed") action = "Cancel reservation";
  if (!workshop) action = "Checking seats…";
  if (busy) action = "Saving…";
  if (error) action = "Refresh availability";

  return (
    <aside id="registration" className="registration" aria-labelledby="registration-title">
      <div className="section-label"><span className="ticket-icon" aria-hidden="true" /> Registration</div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="registration-title">
          {registration?.status === "confirmed" ? "You have a seat."
            : registration?.status === "waitlisted" ? "You’re on the waitlist."
            : available === 0 ? "Join the waitlist." : "Save your seat."}
        </h2>
        <p className="registration-text">
          {registration?.status === "waitlisted"
            ? `Your position is ${registration.position ?? "pending"}. You’ll move up when a seat opens.`
            : registration?.status === "confirmed"
              ? "This browser holds your reservation. Cancel here if you’d like to free up the seat."
              : "Reserve a seat with this browser, or join the waitlist if the workshop is full."}
        </p>
      </div>
      <div className="availability">
        <div className="seat-counts">
          <strong>{available === null ? "Checking availability…" : `${available} ${available === 1 ? "seat" : "seats"} open`}</strong>
          {workshop && <span>{workshop.capacity} total</span>}
        </div>
        <div className="seat-track" aria-hidden="true">
          <span style={{ width: `${workshop?.capacity ? 100 * workshop.confirmed / workshop.capacity : 0}%` }} />
        </div>
        {workshop && <div className="wait-count">{workshop.waiting} on the waitlist</div>}
      </div>
      <button className={registration && !error ? "action secondary" : "action"}
        disabled={busy || (!workshop && !error)}
        onClick={() => void request(error ? "GET" : registration ? "DELETE" : "POST")}>
        {action}<span aria-hidden="true">{error ? "↻" : registration ? "×" : "→"}</span>
      </button>
      <p className="form-feedback">Demo reservations and waitlist spots expire 30 minutes after signup.</p>
      {error && <p role="alert" className="form-feedback error">{error}</p>}
      <p className="form-feedback" role="status">{notice}</p>
    </aside>
  );
}

export default function Home() {
  return (
    <div id="top" className="site">
      <a className="skip-link" href="#main">Skip to workshop</a>
      <header className="header frame">
        <Brand />
        <nav aria-label="Main navigation">
          <a href="#workshop">Workshop details</a>
          <a className="nav-registration" href="#registration">Registration <span aria-hidden="true">↘</span></a>
        </nav>
      </header>
      <main id="main" className="frame">
        <section className="poster" aria-labelledby="workshop-title">
          <div className="poster-copy">
            <div className="poster-label"><span className="terminal-icon" aria-hidden="true">›_</span> Sample DevOps workshop</div>
            <h1 id="workshop-title">Ship your first <em>deployment.</em></h1>
            <p>Take a small web app from a commit to a live URL.</p>
          </div>
          <KeycapArtwork />
        </section>
        <div className="content-grid">
          <section id="workshop" className="workshop" aria-labelledby="details-title">
            <h2 id="details-title">Inside the lab</h2>
            <p className="workshop-intro">For developers who have used Git locally and want to publish their first app.</p>
            <ol className="steps">
              {steps.map(([title, description]) => (
                <li key={title}><strong>{title}</strong><span>{description}</span></li>
              ))}
            </ol>
          </section>
          <Registration />
        </div>
      </main>
      <footer className="footer frame"><span>Benchwork</span><span>Workshop signup demo</span></footer>
    </div>
  );
}
