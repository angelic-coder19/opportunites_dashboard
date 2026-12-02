// POST /api/track — receives page_view / share beacons from AnalyticsTracker.
// Public, anonymous, bot-filtered and rate-limited. Always answers 204 so a
// tracking problem can never surface to visitors.

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CLIENT_EVENT_TYPES, VISITOR_COOKIE, isTrackablePath } from "@/lib/analytics-shared";
import { deviceFromUserAgent, isBot, recordEvent, referrerHost } from "@/lib/analytics";
import { findOpportunityBySlugOrId } from "@/lib/opportunity-lookup";

const TrackSchema = z.object({
  type: z.enum(CLIENT_EVENT_TYPES),
  path: z.string().startsWith("/").max(500),
  referrer: z.string().max(1000).optional().nullable(),
});

const WINDOW_MS = 60_000;
const MAX_EVENTS_PER_WINDOW = 60;
const buckets = new Map<string, { count: number; resetAt: number }>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  if (buckets.size > 10_000) buckets.clear(); // bound memory
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  bucket.count++;
  return bucket.count > MAX_EVENTS_PER_WINDOW;
}

const noContent = () => new NextResponse(null, { status: 204 });

export async function POST(req: NextRequest) {
  const userAgent = req.headers.get("user-agent");
  if (isBot(userAgent)) return noContent();

  const visitorId = req.cookies.get(VISITOR_COOKIE)?.value ?? null;
  if (rateLimited(visitorId ?? req.headers.get("x-forwarded-for") ?? "anon")) return noContent();

  // sendBeacon posts text/plain, so parse the raw body ourselves.
  const parsed = TrackSchema.safeParse(
    await req.text().then((t) => JSON.parse(t)).catch(() => null)
  );
  if (!parsed.success || !isTrackablePath(parsed.data.path)) return noContent();

  const { type, path, referrer } = parsed.data;
  let opportunityId: string | null = null;
  let opportunityTitle: string | null = null;
  const slug = path.match(/^\/opportunity\/([^/?#]+)/)?.[1];
  if (slug) {
    const opp = await findOpportunityBySlugOrId(decodeURIComponent(slug)).catch(() => null);
    opportunityId = opp?.id ?? null;
    opportunityTitle = opp?.title ?? null;
  }

  await recordEvent({
    type,
    path: path.split("?")[0],
    visitorId,
    opportunityId,
    opportunityTitle,
    referrer: referrerHost(referrer, req.nextUrl.hostname),
    device: deviceFromUserAgent(userAgent),
  });
  return noContent();
}
