"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// ─── REUFinder / Pathways generic trigger card ────────────────────────────────

interface GenericScraperCardProps {
  label: string;
  sourceKey: "reufinder" | "pathways";
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunAdded: number | null;
  totalInDb: number;
}

export function GenericScraperCard({
  label,
  sourceKey,
  lastRunAt,
  lastRunStatus,
  lastRunAdded,
  totalInDb,
}: GenericScraperCardProps) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const router = useRouter();

  async function runNow() {
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch(`/api/admin/scrape/${sourceKey}`, { method: "POST" });
      const data = await res.json();
      if (res.status === 409 || data.busy) {
        setResult(`Already running: ${data.error ?? "Try again in a moment."}`);
      } else if (data.ok) {
        setResult(`Done — ${data.added ?? 0} added, ${data.skipped ?? 0} skipped.`);
        router.refresh();
      } else {
        setResult(`Error: ${data.error ?? "Unknown error"}`);
      }
    } catch (err) {
      setResult(`Network error: ${String(err)}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg tracking-widest uppercase text-black">
            {label}
          </h2>
          <p className="font-body mt-0.5 text-xs text-gray-500">
            {totalInDb} opportunities in database
          </p>
        </div>
        {lastRunStatus && <StatusPill status={lastRunStatus} />}
      </div>

      {lastRunAt && (
        <p className="font-body mb-4 text-xs text-gray-500">
          Last run:{" "}
          {new Date(lastRunAt).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}{" "}
          {lastRunAdded !== null && `· ${lastRunAdded} added`}
        </p>
      )}

      <button
        onClick={runNow}
        disabled={running}
        className="font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60"
      >
        {running ? "Running…" : "Run Now"}
      </button>

      {result && (
        <p
          className={`font-body mt-3 text-xs ${result.startsWith("Error") ? "text-red-600" : "text-green-700"}`}
        >
          {result}
        </p>
      )}
    </div>
  );
}

// ─── ColorStack card with OTP auth flow ───────────────────────────────────────

interface ColorStackCardProps {
  connected: boolean;
  sessionValid: boolean;
  connectedEmail: string | null;
  allowedEmails: string[];
  sessionCookieName: string;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunAdded: number | null;
  totalInDb: number;
}

type OtpStep = "idle" | "sent" | "verifying" | "done";

export function ColorStackCard({
  connected: initialConnected,
  sessionValid: initialSessionValid,
  connectedEmail,
  allowedEmails,
  sessionCookieName,
  lastRunAt,
  lastRunStatus,
  lastRunAdded,
  totalInDb,
}: ColorStackCardProps) {
  const [connected, setConnected] = useState(initialConnected);
  const [sessionValid, setSessionValid] = useState(initialSessionValid);
  const [email, setEmail] = useState(
    connectedEmail ?? allowedEmails[0] ?? ""
  );
  const [otpStep, setOtpStep] = useState<OtpStep>("idle");
  const [otp, setOtp] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(
    null
  );
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [cookiePaste, setCookiePaste] = useState("");
  const router = useRouter();

  async function sendOtp() {
    setMessage(null);
    if (!email.trim()) {
      setMessage({ text: "Enter your ColorStack-registered email.", ok: false });
      return;
    }
    setOtpStep("sent");
    try {
      const res = await fetch("/api/admin/colorstack/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (!data.ok) {
        setMessage({ text: data.message, ok: false });
        setOtpStep("idle");
      } else {
        setMessage({ text: data.message, ok: true });
      }
    } catch (err) {
      setMessage({ text: String(err), ok: false });
      setOtpStep("idle");
    }
  }

  async function verifyOtp() {
    if (!otp.trim()) return;
    setOtpStep("verifying");
    setMessage(null);
    try {
      const res = await fetch("/api/admin/colorstack/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: otp.trim(), email: email.trim() }),
      });
      const data = await res.json();
      setMessage({ text: data.message, ok: data.ok });
      if (data.ok) {
        setOtpStep("done");
        setConnected(true);
        setSessionValid(true);
        router.refresh();
      } else {
        setOtpStep("sent");
      }
    } catch (err) {
      setMessage({ text: String(err), ok: false });
      setOtpStep("sent");
    }
  }

  async function pasteCookie() {
    if (!cookiePaste.trim()) return;
    setMessage(null);
    try {
      const res = await fetch("/api/admin/colorstack/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: cookiePaste.trim() }),
      });
      const data = await res.json();
      setMessage({ text: data.message, ok: data.ok });
      if (data.ok) {
        setConnected(true);
        setSessionValid(true);
        setPasteMode(false);
        router.refresh();
      }
    } catch (err) {
      setMessage({ text: String(err), ok: false });
    }
  }

  async function disconnect() {
    await fetch("/api/admin/colorstack/disconnect", { method: "POST" });
    setConnected(false);
    setSessionValid(false);
    setOtpStep("idle");
    setOtp("");
    setMessage(null);
    router.refresh();
  }

  async function syncNow() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch("/api/admin/colorstack/sync", { method: "POST" });
      const data = await res.json();
      if (data.authError || res.status === 401) {
        setSessionValid(false);
        setConnected(false);
        setSyncResult("ColorStack session expired — reconnect with OTP or paste a fresh cookie.");
      } else if (res.status === 409 || data.busy) {
        setSyncResult(`Already running: ${data.error ?? "Try again in a moment."}`);
      } else if (data.ok) {
        setSyncResult(`Done — ${data.added ?? 0} added, ${data.skipped ?? 0} skipped.`);
        router.refresh();
      } else {
        setSyncResult(`Error: ${data.error ?? "Unknown"}`);
      }
    } catch (err) {
      setSyncResult(String(err));
    } finally {
      setSyncing(false);
    }
  }

  const showConnected = connected && sessionValid;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg tracking-widest uppercase text-black">
            ColorStack
          </h2>
          <p className="font-body mt-0.5 text-xs text-gray-500">
            {totalInDb} opportunities in database
          </p>
          {connectedEmail && showConnected && (
            <p className="font-body mt-1 text-xs text-gray-500">
              Connected as {connectedEmail}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {lastRunStatus && <StatusPill status={lastRunStatus} />}
          <span
            className={`font-heading inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-widest ${
              showConnected
                ? "border-green-200 bg-green-50 text-green-700"
                : connected && !sessionValid
                  ? "border-amber-200 bg-amber-50 text-amber-700"
                  : "border-gray-200 bg-gray-100 text-gray-500"
            }`}
          >
            {showConnected
              ? "Connected"
              : connected && !sessionValid
                ? "Expired"
                : "Not connected"}
          </span>
        </div>
      </div>

      {lastRunAt && (
        <p className="font-body mb-4 text-xs text-gray-500">
          Last sync:{" "}
          {new Date(lastRunAt).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}{" "}
          {lastRunAdded !== null && `· ${lastRunAdded} added`}
        </p>
      )}

      {showConnected ? (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={syncNow}
            disabled={syncing}
            className="font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60"
          >
            {syncing ? "Syncing…" : "Sync Now"}
          </button>
          <button
            onClick={disconnect}
            className="font-heading rounded-xl border border-gray-300 px-4 py-2 text-sm uppercase tracking-wide text-gray-700 hover:border-red-300 hover:text-red-600"
          >
            Disconnect
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {connected && !sessionValid && (
            <p className="font-body rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              A stored cookie exists but ColorStack rejected it. Reconnect below
              — no need to disconnect first unless you want to clear the old
              cookie.
            </p>
          )}

          {otpStep === "idle" && (
            <div className="space-y-3">
              <div>
                <label className="font-heading mb-1 block text-[10px] uppercase tracking-widest text-gray-500">
                  ColorStack email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@uapb.edu"
                  className="font-body w-full max-w-sm rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-[#efa522] focus:outline-none"
                />
                <p className="font-body mt-1 text-[11px] text-gray-400">
                  Must be registered with ColorStack. Allowed:{" "}
                  {allowedEmails.join(", ")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={sendOtp}
                  disabled={!email.trim()}
                  className="font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60"
                >
                  Send OTP
                </button>
                <button
                  onClick={() => setPasteMode((p) => !p)}
                  className="font-heading rounded-xl border border-gray-300 px-4 py-2 text-sm uppercase tracking-wide text-gray-600 hover:border-[#efa522] hover:text-[#efa522]"
                >
                  Paste cookie manually
                </button>
              </div>
            </div>
          )}

          {otpStep === "sent" && (
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="font-heading mb-1 block text-[10px] uppercase tracking-widest text-gray-500">
                  Enter OTP sent to {email}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="123456"
                  className="font-body w-36 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-[#efa522] focus:outline-none"
                />
              </div>
              <button
                onClick={verifyOtp}
                disabled={!otp.trim()}
                className="font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60"
              >
                Verify
              </button>
              <button
                onClick={() => {
                  setOtpStep("idle");
                  setOtp("");
                  setMessage(null);
                }}
                className="font-heading rounded-xl border border-gray-300 px-4 py-2 text-sm uppercase tracking-wide text-gray-600"
              >
                Cancel
              </button>
            </div>
          )}

          {otpStep === "verifying" && (
            <p className="font-body text-sm text-gray-600">Verifying…</p>
          )}

          {pasteMode && otpStep === "idle" && (
            <div className="space-y-2">
              <label className="font-heading block text-[10px] uppercase tracking-widest text-gray-500">
                Paste session cookie from browser DevTools
              </label>
              <p className="font-body text-xs text-gray-500">
                Chrome DevTools → Application → Cookies → app.colorstack.io.
                Paste the <strong>value</strong> of{" "}
                <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px]">
                  {sessionCookieName}
                </code>{" "}
                (we add the name automatically), or paste all cookies as{" "}
                <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px]">
                  name=value; name2=value2
                </code>
                . The cookie is verified against ColorStack before saving.
              </p>
              <textarea
                value={cookiePaste}
                onChange={(e) => setCookiePaste(e.target.value)}
                rows={3}
                placeholder={`${sessionCookieName}=eyJ…`}
                className="font-body w-full rounded-lg border border-gray-300 p-2 text-xs focus:border-[#efa522] focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  onClick={pasteCookie}
                  disabled={!cookiePaste.trim()}
                  className="font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60"
                >
                  Verify &amp; Save Cookie
                </button>
                <button
                  onClick={() => {
                    setPasteMode(false);
                    setCookiePaste("");
                    setMessage(null);
                  }}
                  className="font-heading rounded-xl border border-gray-300 px-4 py-2 text-sm uppercase tracking-wide text-gray-600"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {message && (
        <p
          className={`font-body mt-3 text-xs ${message.ok ? "text-green-700" : "text-red-600"}`}
        >
          {message.text}
        </p>
      )}
      {syncResult && (
        <p
          className={`font-body mt-3 text-xs ${syncResult.startsWith("Error") || syncResult.includes("expired") ? "text-red-600" : "text-green-700"}`}
        >
          {syncResult}
        </p>
      )}
    </div>
  );
}

// ─── Shared status pill ───────────────────────────────────────────────────────

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    success: "bg-green-50 text-green-700 border-green-200",
    failed: "bg-red-50 text-red-700 border-red-200",
    running: "bg-blue-50 text-blue-700 border-blue-200",
    skipped: "bg-gray-100 text-gray-500 border-gray-200",
  };
  return (
    <span
      className={`font-heading inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-widest ${map[status] ?? "bg-gray-100 text-gray-600 border-gray-200"}`}
    >
      {status}
    </span>
  );
}
