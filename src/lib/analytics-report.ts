// src/lib/analytics-report.ts
// Aggregations for the admin analytics page. Days are bucketed on the campus
// calendar (America/Chicago) so "today" matches what staff expect.

import { prisma } from "@/lib/prisma";
import { CAMPUS_TIME_ZONE } from "@/lib/dates";

export const RANGE_OPTIONS = [7, 30, 90] as const;
export type RangeDays = (typeof RANGE_OPTIONS)[number];

export function parseRange(value: string | undefined): RangeDays {
  const n = Number(value);
  return (RANGE_OPTIONS as readonly number[]).includes(n) ? (n as RangeDays) : 30;
}

export interface DailyPoint {
  day: string; // YYYY-MM-DD
  pageViews: number;
  visitors: number;
  applyClicks: number;
}

export interface OpportunityStat {
  opportunityId: string | null;
  title: string;
  views: number;
  applyClicks: number;
  applicants: number;
  shares: number;
  stillListed: boolean;
}

export interface AnalyticsReport {
  rangeDays: RangeDays;
  totals: {
    pageViews: number;
    visitors: number;
    applyClicks: number;
    applicants: number;
    shares: number;
  };
  daily: DailyPoint[];
  topOpportunities: OpportunityStat[];
  referrers: Array<{ host: string; visitors: number }>;
  devices: Array<{ device: string; visitors: number }>;
}

export function rangeStart(days: number, now = new Date()): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

export async function getAnalyticsReport(rangeDays: RangeDays): Promise<AnalyticsReport> {
  const since = rangeStart(rangeDays);

  const [totalsRows, dailyRows, oppRows, referrerRows, deviceRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{ page_views: bigint; visitors: bigint; apply_clicks: bigint; applicants: bigint; shares: bigint }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE type = 'page_view')                          AS page_views,
        COUNT(DISTINCT visitor_id) FILTER (WHERE type = 'page_view')        AS visitors,
        COUNT(*) FILTER (WHERE type = 'apply_click')                        AS apply_clicks,
        COUNT(DISTINCT visitor_id) FILTER (WHERE type = 'apply_click')      AS applicants,
        COUNT(*) FILTER (WHERE type = 'share')                              AS shares
      FROM analytics_events
      WHERE created_at >= ${since}
    `,
    prisma.$queryRaw<Array<{ day: string; page_views: bigint; visitors: bigint; apply_clicks: bigint }>>`
      SELECT
        to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${CAMPUS_TIME_ZONE}, 'YYYY-MM-DD') AS day,
        COUNT(*) FILTER (WHERE type = 'page_view')                   AS page_views,
        COUNT(DISTINCT visitor_id) FILTER (WHERE type = 'page_view') AS visitors,
        COUNT(*) FILTER (WHERE type = 'apply_click')                 AS apply_clicks
      FROM analytics_events
      WHERE created_at >= ${since}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.$queryRaw<
      Array<{
        opportunity_id: string | null;
        title: string | null;
        views: bigint;
        apply_clicks: bigint;
        applicants: bigint;
        shares: bigint;
        still_listed: boolean;
      }>
    >`
      SELECT
        e.opportunity_id::text                                             AS opportunity_id,
        COALESCE(MAX(o.title), MAX(e.opportunity_title))                   AS title,
        COUNT(*) FILTER (WHERE e.type = 'page_view')                       AS views,
        COUNT(*) FILTER (WHERE e.type = 'apply_click')                     AS apply_clicks,
        COUNT(DISTINCT e.visitor_id) FILTER (WHERE e.type = 'apply_click') AS applicants,
        COUNT(*) FILTER (WHERE e.type = 'share')                           AS shares,
        BOOL_OR(o.id IS NOT NULL)                                          AS still_listed
      FROM analytics_events e
      LEFT JOIN opportunities o ON o.id = e.opportunity_id
      WHERE e.created_at >= ${since}
        AND (e.opportunity_id IS NOT NULL OR e.opportunity_title IS NOT NULL)
      GROUP BY e.opportunity_id, CASE WHEN e.opportunity_id IS NULL THEN e.opportunity_title END
      ORDER BY apply_clicks DESC, views DESC
      LIMIT 25
    `,
    prisma.$queryRaw<Array<{ host: string; visitors: bigint }>>`
      SELECT referrer AS host, COUNT(DISTINCT visitor_id) AS visitors
      FROM analytics_events
      WHERE created_at >= ${since} AND type = 'page_view' AND referrer IS NOT NULL
      GROUP BY referrer
      ORDER BY visitors DESC
      LIMIT 10
    `,
    prisma.$queryRaw<Array<{ device: string; visitors: bigint }>>`
      SELECT COALESCE(device, 'unknown') AS device, COUNT(DISTINCT visitor_id) AS visitors
      FROM analytics_events
      WHERE created_at >= ${since} AND type = 'page_view'
      GROUP BY 1
      ORDER BY visitors DESC
    `,
  ]);

  const t = totalsRows[0];
  const byDay = new Map(dailyRows.map((r) => [r.day, r]));

  return {
    rangeDays,
    totals: {
      pageViews: Number(t?.page_views ?? 0),
      visitors: Number(t?.visitors ?? 0),
      applyClicks: Number(t?.apply_clicks ?? 0),
      applicants: Number(t?.applicants ?? 0),
      shares: Number(t?.shares ?? 0),
    },
    daily: fillDays(rangeDays).map((day) => {
      const r = byDay.get(day);
      return {
        day,
        pageViews: Number(r?.page_views ?? 0),
        visitors: Number(r?.visitors ?? 0),
        applyClicks: Number(r?.apply_clicks ?? 0),
      };
    }),
    topOpportunities: oppRows.map((r) => ({
      opportunityId: r.opportunity_id,
      title: r.title ?? "(deleted opportunity)",
      views: Number(r.views),
      applyClicks: Number(r.apply_clicks),
      applicants: Number(r.applicants),
      shares: Number(r.shares),
      stillListed: r.still_listed,
    })),
    referrers: referrerRows.map((r) => ({ host: r.host, visitors: Number(r.visitors) })),
    devices: deviceRows.map((r) => ({ device: r.device, visitors: Number(r.visitors) })),
  };
}

/** Every campus calendar day in the range, oldest first (so gaps render as 0). */
export function fillDays(rangeDays: number, now = new Date()): string[] {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: CAMPUS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const days: string[] = [];
  for (let i = rangeDays - 1; i >= 0; i--) {
    days.push(fmt.format(new Date(now.getTime() - i * 86_400_000)));
  }
  return Array.from(new Set(days));
}
