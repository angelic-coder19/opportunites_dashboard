// src/lib/scraper/workday.ts
// Syncs UAPB jobs from the UA System Workday Talent Marketplace into the DB.
//
// Two ways in (Admin → Scrapers):
//  1. Browser bridge (recommended) — a one-paste console script on Jobs Hub
//     fetches every page with the admin's own logged-in session and uploads
//     it in chunks to /api/workday/bridge. If Workday's CSP blocks the upload,
//     the script downloads a JSON file the admin uploads instead.
//  2. Server session — a pasted "Copy as cURL" (or bare token) lets the daily
//     cron fetch directly. Workday sessions expire, so this is best-effort.
//
// Both paths feed the same import pipeline: map → upsert → reconcile. After a
// *complete* snapshot, Workday rows that were not seen are deleted, so filled
// or withdrawn postings disappear from the dashboard instead of going stale.

import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getSource, startRun, finishRun, insertOpportunity, type InsertResult } from "./index";
import {
  WORKDAY_BASE_URL,
  WORKDAY_JOBS_HUB_URL,
  WORKDAY_SEARCH_PATH,
  extractWorkdayJobs,
  isUapbJob,
  mapWorkdayJob,
  normalizeWorkdayJob,
  type WorkdayJob,
  type WorkdaySearchResponse,
} from "./workday-mapping";

export { normalizeWorkdayJob, type WorkdayJob } from "./workday-mapping";

const SOURCE_KEY = "workday";
const DB_SOURCE = "scrape_workday";
const SEARCH_URL = `${WORKDAY_BASE_URL}${WORKDAY_SEARCH_PATH}`;
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const PAGE_LIMIT = 50;
const MAX_PAGES = 40; // 2,000 postings — far above the UA System's open roles
const REQUEST_TIMEOUT_MS = 20_000;
const VALIDATE_TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 3;
const BRIDGE_CODE_TTL_MS = 30 * 60 * 1000;
const IMPORT_TTL_MS = 30 * 60 * 1000;
export const MAX_JOBS_PER_CHUNK = 200;

const KEY_SESSION = "workday_session";
const KEY_TOKEN_LEGACY = "workday_token";
const KEY_CONNECTED_VIA = "workday_connected_via";
const KEY_BRIDGE_CODE = "workday_bridge_code";
const KEY_IMPORT = "workday_import";

export type WorkdayConnectMode = "curl" | "token" | "bridge";

export interface WorkdaySession {
  token: string;
  cookie?: string;
  referer?: string;
  userAgent?: string;
  workdayClient?: string;
  headers?: Record<string, string>;
}

export class WorkdayAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkdayAuthError";
  }
}

export class WorkdayImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkdayImportError";
  }
}

const EXPIRED_SESSION_MSG =
  "Workday session expired. Reconnect with the browser script or paste a fresh cURL (searchJobs → Copy as cURL).";

// ─── Settings storage ─────────────────────────────────────────────────────────

async function getSetting(key: string): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  return row?.value ?? null;
}

async function setSetting(key: string, value: string): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

async function deleteSettings(keys: string[]): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: { in: keys } } });
}

async function getJsonSetting<T>(key: string): Promise<T | null> {
  const raw = await getSetting(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ─── Connection state ─────────────────────────────────────────────────────────

export async function getWorkdayConnectMode(): Promise<WorkdayConnectMode | null> {
  const mode = await getSetting(KEY_CONNECTED_VIA);
  return mode === "curl" || mode === "token" || mode === "bridge" ? mode : null;
}

export async function getWorkdaySession(): Promise<WorkdaySession | null> {
  const parsed = await getJsonSetting<WorkdaySession>(KEY_SESSION);
  if (parsed?.token?.trim()) return { ...parsed, token: parsed.token.trim() };

  const legacy = (await getSetting(KEY_TOKEN_LEGACY))?.trim();
  return legacy ? { token: legacy } : null;
}

export async function getWorkdayToken(): Promise<string | null> {
  return (await getWorkdaySession())?.token ?? null;
}

export async function setWorkdaySession(
  session: WorkdaySession,
  mode: WorkdayConnectMode
): Promise<void> {
  await setSetting(KEY_SESSION, JSON.stringify(session));
  await setSetting(KEY_CONNECTED_VIA, mode);
  await deleteSettings([KEY_TOKEN_LEGACY]);
}

export async function setWorkdayToken(token: string): Promise<void> {
  await setWorkdaySession({ token: token.trim() }, "token");
}

/** Bridge imports work without a server session; keep any cURL session that exists. */
export async function markWorkdayBridgeConnected(): Promise<void> {
  const hasServerSession = !!(await getWorkdaySession());
  if (!hasServerSession) await setSetting(KEY_CONNECTED_VIA, "bridge");
}

export async function clearWorkdayToken(): Promise<void> {
  await deleteSettings([
    KEY_SESSION,
    KEY_TOKEN_LEGACY,
    KEY_CONNECTED_VIA,
    KEY_BRIDGE_CODE,
    KEY_IMPORT,
  ]);
}

export async function isWorkdayConnected(): Promise<boolean> {
  return (await getWorkdayConnectMode()) === "bridge" || !!(await getWorkdaySession());
}

// ─── Bridge codes ─────────────────────────────────────────────────────────────
// A bridge code authorizes one browser import (any number of chunks) until it
// expires or the final chunk arrives. Only one code is valid at a time.

interface BridgeCodeRecord {
  code: string;
  expiresAt: number;
  importId?: string;
}

export async function createWorkdayBridgeCode(): Promise<{ code: string; expiresAt: string }> {
  const code = crypto.randomBytes(24).toString("hex");
  const expiresAt = Date.now() + BRIDGE_CODE_TTL_MS;
  await setSetting(KEY_BRIDGE_CODE, JSON.stringify({ code, expiresAt } satisfies BridgeCodeRecord));
  return { code, expiresAt: new Date(expiresAt).toISOString() };
}

function codesMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Returns the live bridge record for this code, or null if invalid/expired. */
export async function verifyWorkdayBridgeCode(provided: string): Promise<BridgeCodeRecord | null> {
  const record = await getJsonSetting<BridgeCodeRecord>(KEY_BRIDGE_CODE);
  if (!record || !provided) return null;
  if (Date.now() > record.expiresAt) {
    await deleteSettings([KEY_BRIDGE_CODE]);
    return null;
  }
  return codesMatch(provided, record.code) ? record : null;
}

async function attachImportToBridgeCode(record: BridgeCodeRecord, importId: string) {
  await setSetting(KEY_BRIDGE_CODE, JSON.stringify({ ...record, importId }));
}

async function revokeBridgeCode() {
  await deleteSettings([KEY_BRIDGE_CODE]);
}

// ─── HTTP (server session) ────────────────────────────────────────────────────

function buildFetchHeaders(session: WorkdaySession): Record<string, string> {
  const fromCurl = session.headers ?? {};
  const headers: Record<string, string> = {
    Accept: fromCurl.accept ?? "application/json, */*",
    "Content-Type": fromCurl["content-type"] ?? "application/json",
    "session-secure-token": session.token,
    Referer: session.referer ?? fromCurl.referer ?? WORKDAY_JOBS_HUB_URL,
    Origin: fromCurl.origin ?? WORKDAY_BASE_URL,
    "User-Agent": session.userAgent ?? fromCurl["user-agent"] ?? DEFAULT_UA,
  };

  const client = session.workdayClient ?? fromCurl["x-workday-client"];
  if (client) headers["x-workday-client"] = client;

  const skip = new Set(["cookie", "host", "content-length", "accept-encoding", "connection"]);
  const present = new Set(Object.keys(headers).map((k) => k.toLowerCase()));
  for (const [key, value] of Object.entries(fromCurl)) {
    if (skip.has(key) || key.startsWith(":") || present.has(key)) continue;
    headers[key] = value;
  }

  if (session.cookie) headers.Cookie = session.cookie;
  return headers;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** fetch with a timeout and retries on network errors, 429 and 5xx. */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  attempts = MAX_ATTEMPTS
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === attempts) return res;
      lastError = new Error(`Workday returned HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
      if (attempt === attempts) break;
    }
    await sleep(500 * 2 ** (attempt - 1));
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Workday request failed after ${attempts} attempts: ${reason}`);
}

async function readWorkdayJson<T>(res: Response): Promise<T> {
  const contentType = res.headers.get("content-type") ?? "";
  const text = await res.text();

  if (contentType.includes("text/html") || text.trimStart().startsWith("<")) {
    throw new WorkdayAuthError(EXPIRED_SESSION_MSG);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new WorkdayAuthError(
      "Workday returned an unexpected response — reconnect with the browser script or a fresh cURL."
    );
  }
}

async function fetchJobPage(
  session: WorkdaySession,
  offset: number,
  limit = PAGE_LIMIT,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<{ jobs: WorkdayJob[]; total: number | null }> {
  const res = await fetchWithRetry(
    `${SEARCH_URL}?offset=${offset}&limit=${limit}`,
    { headers: buildFetchHeaders(session) },
    timeoutMs
  );
  if (res.status === 401 || res.status === 403) throw new WorkdayAuthError(EXPIRED_SESSION_MSG);
  if (!res.ok) throw new Error(`Workday API returned HTTP ${res.status}`);

  const body = await readWorkdayJson<WorkdaySearchResponse>(res);
  return { jobs: extractWorkdayJobs(body), total: typeof body.total === "number" ? body.total : null };
}

/** Checks the given (or stored) server session with a 1-row request. Never throws. */
export async function validateWorkdaySession(
  sessionInput?: WorkdaySession | string | null
): Promise<{ valid: boolean; reason?: string }> {
  const session =
    typeof sessionInput === "string"
      ? { token: sessionInput.trim() }
      : sessionInput ?? (await getWorkdaySession());

  if (!session?.token?.trim()) return { valid: false, reason: "No Workday session stored." };

  try {
    await fetchJobPage(session, 0, 1, VALIDATE_TIMEOUT_MS);
    return { valid: true };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

// ─── Import pipeline ──────────────────────────────────────────────────────────

export interface WorkdayTotals {
  received: number;
  seenUapb: number;
  added: number;
  updated: number;
  skipped: number;
  filtered: number;
}

const emptyTotals = (): WorkdayTotals => ({
  received: 0,
  seenUapb: 0,
  added: 0,
  updated: 0,
  skipped: 0,
  filtered: 0,
});

function addTotals(a: WorkdayTotals, b: WorkdayTotals): WorkdayTotals {
  return {
    received: a.received + b.received,
    seenUapb: a.seenUapb + b.seenUapb,
    added: a.added + b.added,
    updated: a.updated + b.updated,
    skipped: a.skipped + b.skipped,
    filtered: a.filtered + b.filtered,
  };
}

async function processWorkdayJobs(jobs: WorkdayJob[]): Promise<WorkdayTotals> {
  const totals = emptyTotals();
  totals.received = jobs.length;

  for (const job of jobs) {
    if (!isUapbJob(job)) {
      totals.filtered++;
      continue;
    }
    const mapped = mapWorkdayJob(job);
    if (!mapped) {
      totals.skipped++;
      continue;
    }
    totals.seenUapb++;
    const result: InsertResult = await insertOpportunity(
      mapped.opportunity,
      DB_SOURCE,
      mapped.sourceId,
      mapped.opportunity.applicationUrl ?? undefined
    );
    totals[result]++;
  }
  return totals;
}

/**
 * After a complete snapshot, delete Workday rows that were not seen in it.
 * Guard: if the snapshot would remove more rows than it confirmed (e.g. the
 * admin had a search filter applied), skip — the 45-day stale rule in
 * maintenance will still catch real removals.
 */
async function reconcileWorkday(startedAt: Date, seenUapb: number): Promise<number> {
  const notSeen = {
    source: DB_SOURCE,
    OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: startedAt } }],
  };
  const staleCount = await prisma.opportunity.count({ where: notSeen });
  if (staleCount === 0) return 0;
  if (seenUapb === 0 || (staleCount > seenUapb && staleCount > 10)) {
    console.warn(
      `[workday] Reconcile skipped: ${staleCount} unseen vs ${seenUapb} seen — snapshot looks partial.`
    );
    return 0;
  }
  const { count } = await prisma.opportunity.deleteMany({ where: notSeen });
  if (count > 0) console.log(`[workday] Removed ${count} postings no longer on Workday`);
  return count;
}

async function completeRun(
  runId: string,
  startedAt: Date,
  totals: WorkdayTotals,
  complete: boolean
): Promise<number> {
  const removed = complete ? await reconcileWorkday(startedAt, totals.seenUapb) : 0;
  await finishRun(
    runId,
    "success",
    {
      found: totals.received,
      added: totals.added,
      skipped: totals.skipped + totals.filtered,
      error: complete ? undefined : "Partial snapshot — removed postings were not reconciled.",
    },
    totals.added + totals.updated + removed > 0
  );
  return removed;
}

// ─── Chunked import (browser bridge + JSON upload) ───────────────────────────

interface ImportState {
  id: string;
  runId: string;
  startedAt: number;
  expiresAt: number;
  totals: WorkdayTotals;
}

export interface WorkdayChunkResult {
  importId: string;
  finished: boolean;
  totals: WorkdayTotals;
  removed: number;
  message: string;
}

async function beginImport(): Promise<ImportState> {
  const source = await getSource(SOURCE_KEY);
  const run = await startRun(source.id); // throws ConcurrentRunError if busy
  const state: ImportState = {
    id: crypto.randomUUID(),
    runId: run.id,
    startedAt: run.startedAt.getTime(),
    expiresAt: Date.now() + IMPORT_TTL_MS,
    totals: emptyTotals(),
  };
  await setSetting(KEY_IMPORT, JSON.stringify(state));
  return state;
}

async function loadImport(importId: string): Promise<ImportState> {
  const state = await getJsonSetting<ImportState>(KEY_IMPORT);
  if (!state || state.id !== importId) {
    throw new WorkdayImportError("This import is no longer active. Start a new sync.");
  }
  if (Date.now() > state.expiresAt) {
    await deleteSettings([KEY_IMPORT]);
    throw new WorkdayImportError("This import expired. Start a new sync.");
  }
  return state;
}

function summarize(totals: WorkdayTotals, removed: number): string {
  return (
    `Imported ${totals.seenUapb} UAPB postings from ${totals.received} Workday jobs: ` +
    `${totals.added} new, ${totals.updated} updated, ${removed} removed (no longer listed).`
  );
}

/**
 * Ingests one chunk of raw Workday jobs. The first chunk (no importId) opens
 * an import and a scrape run; `final` closes them, reconciling removed
 * postings when the uploader confirms the snapshot was `complete`.
 */
export async function ingestWorkdayChunk(input: {
  importId?: string | null;
  jobs: unknown[];
  final: boolean;
  complete: boolean;
}): Promise<WorkdayChunkResult> {
  if (input.jobs.length > MAX_JOBS_PER_CHUNK) {
    throw new WorkdayImportError(`Send at most ${MAX_JOBS_PER_CHUNK} jobs per request.`);
  }

  const state = input.importId ? await loadImport(input.importId) : await beginImport();

  try {
    const jobs = input.jobs
      .map((raw) => normalizeWorkdayJob(raw))
      .filter((job): job is WorkdayJob => job !== null);
    state.totals = addTotals(state.totals, await processWorkdayJobs(jobs));
    state.expiresAt = Date.now() + IMPORT_TTL_MS;

    if (!input.final) {
      await setSetting(KEY_IMPORT, JSON.stringify(state));
      return {
        importId: state.id,
        finished: false,
        totals: state.totals,
        removed: 0,
        message: `Received ${state.totals.received} jobs so far…`,
      };
    }

    const removed = await completeRun(state.runId, new Date(state.startedAt), state.totals, input.complete);
    await deleteSettings([KEY_IMPORT]);
    await markWorkdayBridgeConnected();
    return {
      importId: state.id,
      finished: true,
      totals: state.totals,
      removed,
      message: summarize(state.totals, removed),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishRun(
      state.runId,
      "failed",
      { found: state.totals.received, added: state.totals.added, skipped: state.totals.skipped, error: message },
      state.totals.added > 0
    );
    await deleteSettings([KEY_IMPORT]);
    throw error;
  }
}

/** Bridge entry point: authorizes by one-time code and pins the import to it. */
export async function ingestWorkdayBridgeChunk(
  code: string,
  input: { jobs: unknown[]; final: boolean; complete: boolean }
): Promise<WorkdayChunkResult> {
  const record = await verifyWorkdayBridgeCode(code);
  if (!record) {
    throw new WorkdayAuthError(
      "Invalid or expired sync code. Generate a new script in Admin → Scrapers."
    );
  }

  const result = await ingestWorkdayChunk({ importId: record.importId ?? null, ...input });
  if (result.finished) {
    await revokeBridgeCode();
  } else if (!record.importId) {
    await attachImportToBridgeCode(record, result.importId);
  }
  return result;
}

// ─── Server-side sync (cron + "Sync now") ────────────────────────────────────

export type WorkdaySyncStatus = "success" | "auth_error" | "not_connected" | "bridge_only";

export interface WorkdaySyncResult extends WorkdayTotals {
  status: WorkdaySyncStatus;
  removed: number;
  complete: boolean;
  message: string;
}

export async function runWorkdayScraper(): Promise<WorkdaySyncResult> {
  const base = { ...emptyTotals(), removed: 0, complete: false };

  const session = await getWorkdaySession();
  if (!session?.token) {
    const mode = await getWorkdayConnectMode();
    return mode === "bridge"
      ? {
          ...base,
          status: "bridge_only",
          message: "Workday syncs from the browser script — run it from Admin → Scrapers.",
        }
      : { ...base, status: "not_connected", message: "Workday is not connected." };
  }

  const source = await getSource(SOURCE_KEY);
  const run = await startRun(source.id); // throws ConcurrentRunError if busy
  let totals = emptyTotals();

  try {
    let offset = 0;
    let total: number | null = null;
    let complete = false;

    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await fetchJobPage(session, offset);
      total = result.total ?? total;
      if (result.jobs.length === 0) {
        complete = true;
        break;
      }
      totals = addTotals(totals, await processWorkdayJobs(result.jobs));
      offset += result.jobs.length;
      if (total !== null && offset >= total) {
        complete = true;
        break;
      }
    }

    const removed = await completeRun(run.id, run.startedAt, totals, complete);
    return { ...totals, status: "success", removed, complete, message: summarize(totals, removed) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishRun(
      run.id,
      "failed",
      { found: totals.received, added: totals.added, skipped: totals.skipped, error: message },
      totals.added > 0
    );
    if (error instanceof WorkdayAuthError) {
      return { ...totals, status: "auth_error", removed: 0, complete: false, message };
    }
    throw error;
  }
}
