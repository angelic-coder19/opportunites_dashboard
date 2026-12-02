"use client";
// Workday Talent Marketplace card: browser-script sync (recommended), JSON
// upload fallback, and optional server session (cURL / token) for cron sync.

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusPill } from "./ScraperCard";

const JOBS_HUB_URL = "https://wd5.myworkday.com/uasys/d/task/2998$42366.htmld";
const UPLOAD_CHUNK_SIZE = 100;

type ConnectTab = "curl" | "token";
type Notice = { text: string; ok: boolean } | null;

export interface WorkdayCardProps {
  connectMode: "curl" | "token" | "bridge" | null;
  hasServerSession: boolean;
  sessionValid: boolean;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunAdded: number | null;
  lastRunError: string | null;
  totalInDb: number;
}

const primaryBtn =
  "font-heading rounded-xl bg-[#efa522] px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-[#d4901e] disabled:opacity-60";
const secondaryBtn =
  "font-heading rounded-xl border border-gray-300 px-4 py-2 text-sm uppercase tracking-wide text-gray-700 hover:border-[#efa522] disabled:opacity-60";

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
  return { res, data };
}

export function WorkdayCard(props: WorkdayCardProps) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<ConnectTab>("curl");
  const [tokenInput, setTokenInput] = useState("");
  const [curlInput, setCurlInput] = useState("");
  const [busy, setBusy] = useState<null | "connect" | "sync" | "script" | "upload" | "disconnect">(null);
  const [script, setScript] = useState<{ text: string; expiresAt: string } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const serverReady = props.hasServerSession && props.sessionValid;
  const serverExpired = props.hasServerSession && !props.sessionValid;
  const everConnected = props.connectMode !== null || props.hasServerSession;

  const statusLabel = serverReady
    ? "Auto-sync on"
    : serverExpired
      ? "Session expired"
      : props.connectMode === "bridge"
        ? "Browser sync"
        : "Not connected";
  const statusClass = serverReady
    ? "border-green-200 bg-green-50 text-green-700"
    : serverExpired
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : props.connectMode === "bridge"
        ? "border-blue-200 bg-blue-50 text-blue-700"
        : "border-gray-200 bg-gray-100 text-gray-500";

  async function run<T>(kind: NonNullable<typeof busy>, fn: () => Promise<T>) {
    setBusy(kind);
    setNotice(null);
    try {
      return await fn();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), ok: false });
    } finally {
      setBusy(null);
    }
  }

  const generateScript = () =>
    run("script", async () => {
      const res = await fetch("/api/admin/workday/bridge-code", { cache: "no-store" });
      const data = await res.json();
      if (!data.ok) throw new Error(data.message ?? "Could not generate a sync script.");
      setScript({ text: data.script, expiresAt: data.expiresAt });
      try {
        await navigator.clipboard.writeText(data.script);
        setNotice({ text: "Script generated and copied — paste it into the Workday console.", ok: true });
      } catch {
        setNotice({ text: "Script generated — copy it from the box below.", ok: true });
      }
    });

  const copyScript = () =>
    run("script", async () => {
      if (!script) return;
      await navigator.clipboard.writeText(script.text);
      setNotice({ text: "Script copied.", ok: true });
    });

  const connect = (mode: "curl" | "token") =>
    run("connect", async () => {
      const body = mode === "curl" ? { mode, curl: curlInput.trim() } : { mode, token: tokenInput.trim() };
      const { data } = await postJson("/api/admin/workday/connect", body);
      setNotice({ text: data.message, ok: !!data.ok });
      if (data.ok) {
        setCurlInput("");
        setTokenInput("");
        router.refresh();
      }
    });

  const syncNow = () =>
    run("sync", async () => {
      const { data } = await postJson("/api/admin/workday/sync", {});
      setNotice({ text: data.message ?? (data.ok ? "Sync complete." : "Sync failed."), ok: !!data.ok });
      router.refresh();
    });

  const uploadFile = (file: File) =>
    run("upload", async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("That file isn't valid JSON. Use the file downloaded by the Workday script.");
      }
      const payload = parsed as { jobs?: unknown[]; complete?: boolean };
      const jobs = Array.isArray(parsed) ? parsed : payload.jobs;
      if (!Array.isArray(jobs)) throw new Error("No jobs found in that file.");
      const complete = !Array.isArray(parsed) && payload.complete === true;

      let importId: string | null = null;
      let last: { message?: string } = {};
      for (let i = 0; i < jobs.length || i === 0; i += UPLOAD_CHUNK_SIZE) {
        const final = i + UPLOAD_CHUNK_SIZE >= jobs.length;
        const { data } = await postJson("/api/admin/workday/import", {
          importId,
          jobs: jobs.slice(i, i + UPLOAD_CHUNK_SIZE),
          final,
          complete,
        });
        if (!data.ok) throw new Error(data.message ?? "Import failed.");
        importId = data.importId;
        last = data;
        if (final) break;
        setNotice({ text: `Uploading… ${i + UPLOAD_CHUNK_SIZE} / ${jobs.length}`, ok: true });
      }
      setNotice({ text: last.message ?? "Import complete.", ok: true });
      router.refresh();
    });

  const disconnect = () =>
    run("disconnect", async () => {
      if (!confirm("Disconnect Workday? Imported jobs stay on the dashboard.")) return;
      await postJson("/api/admin/workday/disconnect", {});
      setScript(null);
      router.refresh();
    });

  const tabBtn = (id: ConnectTab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`font-heading rounded-lg px-3 py-1.5 text-[10px] uppercase tracking-widest transition-colors ${
        tab === id ? "bg-[#efa522] text-black" : "border border-gray-200 bg-white text-gray-600 hover:border-gray-300"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg tracking-widest uppercase text-black">
            Workday Talent Marketplace
          </h2>
          <p className="font-body mt-0.5 text-xs text-gray-500">
            {props.totalInDb} UAPB jobs on the dashboard · postings removed from Workday are removed here
          </p>
        </div>
        <div className="flex items-center gap-2">
          {props.lastRunStatus && <StatusPill status={props.lastRunStatus} />}
          <span className={`font-heading inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-widest ${statusClass}`}>
            {statusLabel}
          </span>
        </div>
      </div>

      {props.lastRunAt && (
        <p className="font-body mb-1 text-xs text-gray-500">
          Last sync:{" "}
          {new Date(props.lastRunAt).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
          {props.lastRunAdded !== null && ` · ${props.lastRunAdded} added`}
        </p>
      )}
      {props.lastRunStatus === "failed" && props.lastRunError && (
        <p className="font-body mb-3 text-xs text-red-600">Last error: {props.lastRunError}</p>
      )}

      {/* ── Browser sync: always available ─────────────────────────────── */}
      <div className="mt-3 space-y-3 rounded-xl border border-gray-100 bg-gray-50/60 p-4">
        <h3 className="font-heading text-[11px] uppercase tracking-widest text-gray-700">
          Sync from your browser {!serverReady && <span className="text-[#c47d0a]">(recommended)</span>}
        </h3>
        <ol className="font-body list-decimal space-y-1 pl-4 text-xs text-gray-600">
          <li>
            Log into{" "}
            <a href={JOBS_HUB_URL} target="_blank" rel="noopener noreferrer" className="text-[#c47d0a] underline">
              Workday Jobs Hub
            </a>{" "}
            and clear any search filters.
          </li>
          <li>Click <strong>Generate sync script</strong> (it is copied automatically).</li>
          <li>
            On the Workday tab open DevTools → Console, paste, press Enter. (Chrome may ask you to type{" "}
            <code className="rounded bg-white px-1">allow pasting</code> first.)
          </li>
          <li>If it says it is waiting, scroll the job list once. A popup confirms when it is done.</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <button onClick={generateScript} disabled={busy !== null} className={primaryBtn}>
            {busy === "script" ? "Generating…" : "Generate sync script"}
          </button>
          {script && (
            <button onClick={copyScript} disabled={busy !== null} className={secondaryBtn}>
              Copy again
            </button>
          )}
          <button onClick={() => fileInput.current?.click()} disabled={busy !== null} className={secondaryBtn}>
            {busy === "upload" ? "Uploading…" : "Upload file"}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void uploadFile(file);
            }}
          />
        </div>
        <p className="font-body text-[11px] text-gray-500">
          If Workday blocks the upload, the script downloads a <code>.json</code> file instead — use{" "}
          <strong>Upload file</strong> to import it.
        </p>
        {script && (
          <div>
            <p className="font-body mb-1 text-[11px] text-gray-500">
              Script valid until {new Date(script.expiresAt).toLocaleTimeString()}.
            </p>
            <textarea
              readOnly
              value={script.text}
              rows={6}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono w-full rounded-lg border border-gray-300 bg-white p-2 text-[10px] leading-relaxed"
            />
          </div>
        )}
      </div>

      {/* ── Server session: optional automatic daily sync ──────────────── */}
      <div className="mt-4 space-y-3">
        {serverReady ? (
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={syncNow} disabled={busy !== null} className={primaryBtn}>
              {busy === "sync" ? "Syncing…" : "Sync now (server)"}
            </button>
            <span className="font-body text-xs text-gray-500">Daily automatic sync is active (3 AM UTC).</span>
          </div>
        ) : (
          <details className="group" open={serverExpired}>
            <summary className="font-heading cursor-pointer text-[11px] uppercase tracking-widest text-gray-500 hover:text-gray-700">
              Optional: enable automatic daily sync
            </summary>
            <div className="mt-3 space-y-3">
              {serverExpired && (
                <p className="font-body rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Workday rejected the stored session (they expire). Paste a fresh cURL, or keep using browser sync.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {tabBtn("curl", "Paste cURL")}
                {tabBtn("token", "Token only")}
              </div>
              {tab === "curl" ? (
                <>
                  <p className="font-body text-xs text-gray-500">
                    On Jobs Hub: DevTools → Network → click a{" "}
                    <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px]">searchJobs</code> request →
                    right-click → Copy → Copy as cURL. Paste the whole command.
                  </p>
                  <textarea
                    value={curlInput}
                    onChange={(e) => setCurlInput(e.target.value)}
                    rows={5}
                    placeholder="curl 'https://wd5.myworkday.com/uasys/internalapi/.../searchJobs?...' -H 'session-secure-token: ...'"
                    className="font-mono w-full rounded-lg border border-gray-300 p-2 text-[10px] focus:border-[#efa522] focus:outline-none"
                  />
                  <button onClick={() => connect("curl")} disabled={busy !== null || !curlInput.trim()} className={primaryBtn}>
                    {busy === "connect" ? "Verifying…" : "Connect with cURL"}
                  </button>
                </>
              ) : (
                <>
                  <p className="font-body text-xs text-gray-500">
                    Paste only the <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px]">session-secure-token</code>{" "}
                    value. Often rejected without cookies — prefer cURL.
                  </p>
                  <textarea
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    rows={2}
                    className="font-body w-full rounded-lg border border-gray-300 p-2 text-xs focus:border-[#efa522] focus:outline-none"
                  />
                  <button onClick={() => connect("token")} disabled={busy !== null || !tokenInput.trim()} className={secondaryBtn}>
                    {busy === "connect" ? "Verifying…" : "Connect with token"}
                  </button>
                </>
              )}
            </div>
          </details>
        )}

        {everConnected && (
          <button
            onClick={disconnect}
            disabled={busy !== null}
            className="font-heading text-[11px] uppercase tracking-widest text-gray-400 hover:text-red-600"
          >
            Disconnect Workday
          </button>
        )}
      </div>

      {notice && (
        <p role="status" className={`font-body mt-3 text-xs ${notice.ok ? "text-green-700" : "text-red-600"}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
