// GET /api/admin/workday/status  (admin only)

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getWorkdayConnectMode,
  getWorkdaySession,
  validateWorkdaySession,
} from "@/lib/scraper/workday";

export const dynamic = "force-dynamic";

export async function GET() {
  const [session, connectMode] = await Promise.all([getWorkdaySession(), getWorkdayConnectMode()]);
  // Validate the full stored session (cookie + headers), not just the token.
  const sessionValid = session ? (await validateWorkdaySession(session)).valid : false;

  const [source, totalInDb] = await Promise.all([
    prisma.scrapeSource.findUnique({
      where: { sourceKey: "workday" },
      include: { runs: { orderBy: { startedAt: "desc" }, take: 1 } },
    }),
    prisma.opportunity.count({ where: { source: "scrape_workday" } }),
  ]);
  const lastRun = source?.runs[0] ?? null;

  return NextResponse.json({
    ok: true,
    connectMode,
    hasServerSession: !!session,
    sessionValid,
    totalInDb,
    lastRunAt: lastRun?.completedAt?.toISOString() ?? null,
    lastRunStatus: lastRun?.status ?? null,
    lastRunAdded: lastRun?.opportunitiesAdded ?? null,
    lastRunError: lastRun?.errorMessage ?? null,
  });
}
