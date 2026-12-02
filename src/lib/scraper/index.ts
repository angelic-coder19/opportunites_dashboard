// src/lib/scraper/index.ts
// Shared utilities used by all scrapers.

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma, ScrapeSource, ScrapeRun } from "@/generated/prisma";
import type { OpportunityCategory } from "@/types";
import { campusToday, parseIsoDate, toIsoDate } from "@/lib/dates";
import { opportunityDedupeKey, urlVariants } from "@/lib/dedupe";
import { ensureScrapeSource } from "./scrape-sources";

function isUniqueConstraintViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "P2002"
  );
}

export function hashContent(html: string): string {
  return crypto.createHash("sha256").update(html).digest("hex");
}

/** Returns the ScrapeSource row for a given key, auto-creating known sources if missing. */
export async function getSource(sourceKey: string): Promise<ScrapeSource> {
  let source = await prisma.scrapeSource.findUnique({
    where: { sourceKey },
  });

  if (!source) {
    await ensureScrapeSource(sourceKey);
    source = await prisma.scrapeSource.findUnique({
      where: { sourceKey },
    });
  }

  if (!source) throw new Error(`Scrape source not found: ${sourceKey}`);
  if (!source.isActive) throw new Error(`Scrape source is disabled: ${sourceKey}`);
  return source;
}

/**
 * Thrown when a scrape run is already in progress for the same source.
 * Callers (admin routes) should catch this and return HTTP 409.
 */
export class ConcurrentRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConcurrentRunError";
  }
}

// Runs stuck in "running" for longer than this are considered stale/crashed.
const STALE_RUN_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Creates a scrape_runs row and returns it.
 * Throws ConcurrentRunError if another run is already in progress.
 * Automatically kills stale runs (> 10 min old) so crashes don't lock the source forever.
 */
export async function startRun(sourceId: string): Promise<ScrapeRun> {
  const runningRun = await prisma.scrapeRun.findFirst({
    where: { sourceId, status: "running" },
    orderBy: { startedAt: "desc" },
  });

  if (runningRun) {
    const age = Date.now() - runningRun.startedAt.getTime();
    if (age < STALE_RUN_MS) {
      const minutesLeft = Math.ceil((STALE_RUN_MS - age) / 60_000);
      throw new ConcurrentRunError(
        `A sync is already in progress for this source. Try again in ~${minutesLeft} minute${minutesLeft !== 1 ? "s" : ""}.`
      );
    }
    // Stale run — mark as failed so it no longer blocks
    await prisma.scrapeRun.update({
      where: { id: runningRun.id },
      data: {
        status: "failed",
        completedAt: new Date(),
        errorMessage: "Timed out — killed by a newer run",
      },
    });
  }

  return prisma.scrapeRun.create({
    data: { sourceId, status: "running" },
  });
}

/**
 * Compares newHash against the stored content hash.
 * Returns true if the content has changed (or no hash is stored yet).
 */
export async function hasContentChanged(
  sourceId: string,
  newHash: string
): Promise<boolean> {
  const source = await prisma.scrapeSource.findUnique({
    where: { id: sourceId },
    select: { contentHash: true },
  });
  return source?.contentHash !== newHash;
}

/** Updates the stored content hash and timestamps after a successful parse. */
export async function updateContentHash(
  sourceId: string,
  newHash: string
): Promise<void> {
  await prisma.scrapeSource.update({
    where: { id: sourceId },
    data: {
      contentHash: newHash,
      lastCheckedAt: new Date(),
      lastChangedAt: new Date(),
      consecutiveEmptyRuns: 0,
    },
  });
}

/**
 * Records that the page was checked but content had not changed.
 * Unchanged content means every row from this source is still listed, so their
 * lastSeenAt is refreshed — otherwise stale-row cleanup would wrongly remove them.
 */
export async function recordNoChange(sourceId: string): Promise<void> {
  const now = new Date();
  const source = await prisma.scrapeSource.update({
    where: { id: sourceId },
    data: {
      lastCheckedAt: now,
      consecutiveEmptyRuns: { increment: 1 },
    },
    select: { sourceKey: true },
  });
  await prisma.opportunity.updateMany({
    where: { source: opportunitySourceFor(source.sourceKey) },
    data: { lastSeenAt: now },
  });
}

/** ScrapeSource.sourceKey ("workday") → Opportunity.source ("scrape_workday"). */
export function opportunitySourceFor(sourceKey: string): string {
  return `scrape_${sourceKey}`;
}

export interface RunResult {
  found: number;
  added: number;
  skipped: number;
  tokens?: number;
  error?: string;
}

/** Finalises a scrape_runs row. */
export async function finishRun(
  runId: string,
  status: "success" | "failed" | "skipped",
  result: RunResult,
  contentChanged: boolean
): Promise<void> {
  await prisma.scrapeRun.update({
    where: { id: runId },
    data: {
      status,
      completedAt: new Date(),
      contentChanged,
      opportunitiesFound: result.found,
      opportunitiesAdded: result.added,
      opportunitiesSkipped: result.skipped,
      llmTokensUsed: result.tokens ?? 0,
      errorMessage: result.error ?? null,
    },
  });
}

export interface ExtractedOpportunity {
  title: string;
  institution: string;
  summary: string;
  deadline: string | null;          // YYYY-MM-DD or null
  applicationUrl: string | null;
  contactEmail: string | null;
  citizenshipReq: string | null;
  levels: string | null;
  tags: string[];
  /** Defaults to "Off-campus summer research program". */
  category?: OpportunityCategory;
}

export type InsertResult = "added" | "updated" | "skipped";

/**
 * Upserts one scraped opportunity.
 *
 *  - "added":   new row created
 *  - "updated": existing row (same source + sourceId) had fields refreshed
 *  - "skipped": nothing to change, expired, invalid, or a duplicate of a row
 *               from another source (same apply URL or same title+institution)
 *
 * Every row we see gets lastSeenAt = now, which drives stale-row cleanup.
 * Inserts are race-safe: the DB unique constraint (P2002) is the final arbiter.
 */
export async function insertOpportunity(
  data: ExtractedOpportunity,
  source: string,
  sourceId: string,
  sourceUrl?: string
): Promise<InsertResult> {
  const title = data.title?.trim();
  const institution = data.institution?.trim();
  if (!title || !institution) {
    console.warn(
      `[scraper] Skipping ${source}/${sourceId}: missing required field (title="${data.title}", institution="${data.institution}")`
    );
    return "skipped";
  }

  const deadline = parseIsoDate(data.deadline);
  if (deadline && deadline < campusToday()) {
    return "skipped"; // already closed — maintenance removes any stored copy
  }

  const now = new Date();
  const dedupeKey = opportunityDedupeKey(title, institution);
  const category = data.category ?? "Off-campus summer research program";

  const existing = await prisma.opportunity.findUnique({
    where: { source_sourceId: { source, sourceId } },
  });

  if (existing) {
    const updates: Prisma.OpportunityUpdateInput = {};

    if (deadline && toIsoDate(existing.deadline) !== toIsoDate(deadline)) {
      updates.deadline = deadline;
    }
    if (title !== existing.title) {
      updates.title = title;
    }
    if (
      data.summary &&
      data.summary.length > (existing.summary?.length ?? 0) &&
      (existing.summary?.length ?? 0) < 120
    ) {
      updates.summary = data.summary;
    }
    if (data.applicationUrl && !existing.applicationUrl) {
      updates.applicationUrl = data.applicationUrl;
    }
    if (data.category && existing.category !== data.category) {
      updates.category = data.category;
    }
    if (existing.dedupeKey !== dedupeKey) {
      updates.dedupeKey = dedupeKey;
    }

    const changed = Object.keys(updates).length > 0;
    await prisma.opportunity.update({
      where: { id: existing.id },
      data: { ...updates, lastSeenAt: now },
    });
    return changed ? "updated" : "skipped";
  }

  const duplicate = await findDuplicate({
    source,
    dedupeKey,
    applicationUrl: data.applicationUrl,
  });
  if (duplicate) {
    console.log(
      `[scraper] Duplicate skipped: ${source}/${sourceId} matches ${duplicate.source}/${duplicate.sourceId ?? duplicate.id}`
    );
    return "skipped";
  }

  const extraTags: string[] = [];
  if (data.citizenshipReq) extraTags.push(data.citizenshipReq);
  if (data.levels) extraTags.push(data.levels);

  try {
    await prisma.opportunity.create({
      data: {
        title,
        institution,
        summary: data.summary,
        category,
        deadline,
        applicationUrl: data.applicationUrl ?? null,
        contactEmail: data.contactEmail ?? null,
        tags: Array.from(new Set([...data.tags, ...extraTags].filter(Boolean))),
        source,
        sourceId,
        sourceUrl: sourceUrl ?? null,
        dedupeKey,
        lastSeenAt: now,
        status: "active",
      },
    });
    return "added";
  } catch (err) {
    if (isUniqueConstraintViolation(err)) return "skipped";
    throw err;
  }
}

/**
 * Finds a stored row that is the same opportunity under another identity:
 *  - same apply URL (any spelling) from a different source, or
 *  - same title + institution.
 * Workday is exempt from same-source title matching: a university can post
 * several openings with the same title ("Custodian") that are distinct jobs.
 */
export async function findDuplicate(input: {
  source: string;
  dedupeKey: string;
  applicationUrl: string | null;
  excludeId?: string;
  /** Also match the same apply URL within the same source (admin entries). */
  includeSameSourceUrl?: boolean;
}) {
  const urls = urlVariants(input.applicationUrl);
  const titleMatch: Prisma.OpportunityWhereInput =
    input.source === "scrape_workday"
      ? { dedupeKey: input.dedupeKey, NOT: { source: input.source } }
      : { dedupeKey: input.dedupeKey };

  return prisma.opportunity.findFirst({
    where: {
      ...(input.excludeId ? { NOT: { id: input.excludeId } } : {}),
      OR: [
        titleMatch,
        ...(urls.length > 0
          ? [
              input.includeSameSourceUrl
                ? { applicationUrl: { in: urls } }
                : { applicationUrl: { in: urls }, NOT: { source: input.source } },
            ]
          : []),
      ],
    },
    select: { id: true, source: true, sourceId: true, title: true },
  });
}
