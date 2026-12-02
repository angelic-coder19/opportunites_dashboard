// src/lib/purge-opportunities.ts
// Keeps the opportunities table clean so the public site never shows stale data:
//   1. expired     — deadline before today (campus calendar) → deleted
//   2. invalid     — placeholder / test / unusable rows → deleted
//   3. stale       — scraped rows with no deadline that their source stopped
//                    listing for STALE_AFTER_DAYS → deleted
//   4. duplicates  — rows sharing a title+institution fingerprint → best kept
//   5. analytics   — events older than ANALYTICS_RETENTION_DAYS → deleted
//
// Runs from the daily cron (/api/cron/purge-expired) and, throttled, from page
// renders so cleanup still happens if the cron is not configured.

import { prisma } from "@/lib/prisma";
import { campusToday } from "@/lib/dates";
import { opportunityDedupeKey, pickRowToKeep } from "@/lib/dedupe";
import { opportunitySourceFor } from "@/lib/scraper";

export const STALE_AFTER_DAYS = 45;
export const ANALYTICS_RETENTION_DAYS = 400;
const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000; // at most hourly from page renders
const MAINTENANCE_SETTING_KEY = "maintenance_last_run_at";

function log(kind: string, count: number) {
  if (count > 0) {
    console.log(`[maintenance] Deleted ${count} ${kind} row${count === 1 ? "" : "s"}`);
  }
}

/** Delete opportunities whose deadline has passed (null deadline = rolling, kept). */
export async function purgeExpiredOpportunities(): Promise<number> {
  const { count } = await prisma.opportunity.deleteMany({
    where: { deadline: { not: null, lt: campusToday() } },
  });
  log("expired", count);
  return count;
}

/** Remove mock, placeholder, and incomplete rows that should not appear publicly. */
export async function purgeInvalidOpportunities(): Promise<number> {
  const { count } = await prisma.opportunity.deleteMany({
    where: {
      OR: [
        { applicationUrl: { contains: "example.com", mode: "insensitive" } },
        { applicationUrl: { contains: "placeholder", mode: "insensitive" } },
        { applicationUrl: { contains: "localhost", mode: "insensitive" } },
        { AND: [{ applicationUrl: null }, { source: "manual" }] },
        { AND: [{ applicationUrl: "" }, { source: "manual" }] },
        {
          source: "scrape_pathways",
          applicationUrl: { contains: "pathwaystoscience.org", mode: "insensitive" },
        },
        { title: { contains: "test opportunity", mode: "insensitive" } },
        { title: { contains: "lorem ipsum", mode: "insensitive" } },
        { institution: { in: ["Unknown Institution", "TBD", "N/A", "Example University"] } },
      ],
    },
  });
  log("invalid", count);
  return count;
}

/**
 * Scraped rows with no deadline can't expire on their own. A row is stale when
 * BOTH hold:
 *   - it hasn't been seen for STALE_AFTER_DAYS, and
 *   - its source has completed a successful run since then (so the source was
 *     actually checked and the listing was gone).
 * The second condition means a disconnected or broken scraper never causes its
 * still-valid listings to vanish. Snapshot sources (Workday) also reconcile
 * immediately after each complete sync; this is the safety net for the rest.
 */
export async function purgeStaleScrapedOpportunities(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_AFTER_DAYS * 86_400_000);
  const sources = await prisma.scrapeSource.findMany({
    select: {
      sourceKey: true,
      runs: {
        where: { status: "success" },
        orderBy: { startedAt: "desc" },
        take: 1,
        select: { startedAt: true },
      },
    },
  });

  let total = 0;
  for (const source of sources) {
    const lastSuccess = source.runs[0]?.startedAt;
    if (!lastSuccess) continue;
    const notSeenBefore = lastSuccess < cutoff ? lastSuccess : cutoff;
    const { count } = await prisma.opportunity.deleteMany({
      where: {
        source: opportunitySourceFor(source.sourceKey),
        deadline: null,
        isFeatured: false,
        lastSeenAt: { lt: notSeenBefore },
      },
    });
    total += count;
  }
  log("stale", total);
  return total;
}

/** Fill dedupe_key for rows created before it existed or edited outside the app. */
export async function backfillDedupeKeys(): Promise<number> {
  const rows = await prisma.opportunity.findMany({
    where: { dedupeKey: null },
    select: { id: true, title: true, institution: true },
    take: 5000,
  });
  for (const row of rows) {
    await prisma.opportunity.update({
      where: { id: row.id },
      data: { dedupeKey: opportunityDedupeKey(row.title, row.institution) },
    });
  }
  return rows.length;
}

/**
 * Collapse rows that are the same opportunity (same title + institution).
 * Groups made only of Workday rows are left alone — a university can have
 * several open positions with the same title.
 */
export async function purgeDuplicateOpportunities(): Promise<number> {
  const groups = await prisma.opportunity.groupBy({
    by: ["dedupeKey"],
    where: { dedupeKey: { not: null } },
    _count: { _all: true },
    having: { dedupeKey: { _count: { gt: 1 } } },
  });
  if (groups.length === 0) return 0;

  const rows = await prisma.opportunity.findMany({
    where: { dedupeKey: { in: groups.map((g) => g.dedupeKey!) } },
    select: {
      id: true,
      dedupeKey: true,
      source: true,
      status: true,
      isFeatured: true,
      applicationUrl: true,
      deadline: true,
      createdAt: true,
    },
  });

  const byKey = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byKey.get(row.dedupeKey!) ?? [];
    list.push(row);
    byKey.set(row.dedupeKey!, list);
  }

  const toDelete: string[] = [];
  for (const group of Array.from(byKey.values())) {
    if (group.every((r) => r.source === "scrape_workday")) continue;
    const keep = pickRowToKeep(group);
    for (const row of group) {
      if (row.id !== keep.id) toDelete.push(row.id);
    }
  }

  if (toDelete.length === 0) return 0;
  const { count } = await prisma.opportunity.deleteMany({
    where: { id: { in: toDelete } },
  });
  log("duplicate", count);
  return count;
}

export async function purgeOldAnalytics(): Promise<number> {
  const cutoff = new Date(Date.now() - ANALYTICS_RETENTION_DAYS * 86_400_000);
  const { count } = await prisma.analyticsEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return count;
}

export interface MaintenanceResult {
  deletedInvalid: number;
  deletedExpired: number;
  deletedStale: number;
  deletedDuplicates: number;
  deletedAnalytics: number;
}

/** Full cleanup pass. Steps run sequentially so counts are deterministic. */
export async function runOpportunityMaintenance(): Promise<MaintenanceResult> {
  const deletedInvalid = await purgeInvalidOpportunities();
  const deletedExpired = await purgeExpiredOpportunities();
  const deletedStale = await purgeStaleScrapedOpportunities();
  await backfillDedupeKeys();
  const deletedDuplicates = await purgeDuplicateOpportunities();
  const deletedAnalytics = await purgeOldAnalytics();

  await prisma.appSetting.upsert({
    where: { key: MAINTENANCE_SETTING_KEY },
    update: { value: new Date().toISOString() },
    create: { key: MAINTENANCE_SETTING_KEY, value: new Date().toISOString() },
  });

  return { deletedInvalid, deletedExpired, deletedStale, deletedDuplicates, deletedAnalytics };
}

let lastLocalRun = 0;

/**
 * Runs maintenance at most once per MAINTENANCE_INTERVAL_MS across all server
 * instances (tracked in app_settings). Never throws — a cleanup failure must
 * not take the public page down.
 */
export async function runMaintenanceIfDue(): Promise<void> {
  const now = Date.now();
  if (now - lastLocalRun < MAINTENANCE_INTERVAL_MS) return;
  lastLocalRun = now;

  try {
    const row = await prisma.appSetting.findUnique({ where: { key: MAINTENANCE_SETTING_KEY } });
    const last = row ? Date.parse(row.value) : 0;
    if (Number.isFinite(last) && now - last < MAINTENANCE_INTERVAL_MS) return;
    await runOpportunityMaintenance();
  } catch (error) {
    console.error("[maintenance] failed:", error);
  }
}
