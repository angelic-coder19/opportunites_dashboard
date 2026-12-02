// src/lib/analytics.ts
// Server-side recording of anonymous usage events.
//
// Privacy: no IP addresses, names or emails are stored. A visitor is a random
// id in a first-party cookie; referrers are reduced to their hostname.
// Recording never throws — analytics must not break the page or the redirect.

import { prisma } from "@/lib/prisma";
import type { AnalyticsEventType } from "@/lib/analytics-shared";

const BOT_RE =
  /bot|crawl|spider|slurp|preview|fetch|monitor|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios|node-fetch|go-http|facebookexternalhit|whatsapp|telegram|discord|slack|linkedin|embedly|vercel/i;

export function isBot(userAgent: string | null | undefined): boolean {
  return !userAgent || BOT_RE.test(userAgent);
}

export function deviceFromUserAgent(userAgent: string | null | undefined): "mobile" | "tablet" | "desktop" {
  const ua = userAgent ?? "";
  if (/ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)) return "mobile";
  return "desktop";
}

/** Reduce a referrer URL to its host; drop self-referrals and junk. */
export function referrerHost(referrer: string | null | undefined, ownHost?: string | null): string | null {
  if (!referrer) return null;
  try {
    const host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, "");
    if (!host || (ownHost && host === ownHost.toLowerCase().replace(/^www\./, ""))) return null;
    return host.slice(0, 200);
  } catch {
    return null;
  }
}

const VISITOR_ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

export function sanitizeVisitorId(value: string | null | undefined): string | null {
  return value && VISITOR_ID_RE.test(value) ? value : null;
}

export interface RecordEventInput {
  type: AnalyticsEventType;
  path?: string | null;
  visitorId?: string | null;
  opportunityId?: string | null;
  opportunityTitle?: string | null;
  referrer?: string | null;
  device?: string | null;
}

export async function recordEvent(input: RecordEventInput): Promise<void> {
  try {
    await prisma.analyticsEvent.create({
      data: {
        type: input.type,
        path: input.path?.slice(0, 500) ?? null,
        visitorId: sanitizeVisitorId(input.visitorId),
        opportunityId: input.opportunityId ?? null,
        opportunityTitle: input.opportunityTitle?.slice(0, 300) ?? null,
        referrer: input.referrer ?? null,
        device: input.device ?? null,
      },
    });
  } catch (error) {
    console.error("[analytics] failed to record event:", error);
  }
}
