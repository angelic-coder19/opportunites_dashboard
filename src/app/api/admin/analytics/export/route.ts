// GET /api/admin/analytics/export?days=30  (admin only) — raw events as CSV.

import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseRange, rangeStart } from "@/lib/analytics-report";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // neutralize spreadsheet formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  const days = parseRange(req.nextUrl.searchParams.get("days") ?? undefined);
  const events = await prisma.analyticsEvent.findMany({
    where: { createdAt: { gte: rangeStart(days) } },
    orderBy: { createdAt: "asc" },
    take: 100_000,
  });

  const header = ["created_at", "type", "path", "opportunity_id", "opportunity_title", "visitor_id", "referrer", "device"];
  const lines = [header.join(",")];
  for (const e of events) {
    lines.push(
      [e.createdAt, e.type, e.path, e.opportunityId, e.opportunityTitle, e.visitorId, e.referrer, e.device]
        .map(csvCell)
        .join(",")
    );
  }

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="uapb-opportunities-analytics-${days}d.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
