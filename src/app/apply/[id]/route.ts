// GET /apply/:id — every "Apply" button on the site goes through here.
// Logs an anonymous apply_click, then redirects to the opportunity's real
// application URL. Works without JavaScript, so counts are reliable.

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { VISITOR_COOKIE } from "@/lib/analytics-shared";
import { deviceFromUserAgent, isBot, recordEvent, referrerHost } from "@/lib/analytics";
import { isUuidParam } from "@/lib/opportunity-url";

export const dynamic = "force-dynamic";

function safeExternalUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const home = new URL("/", req.nextUrl.origin);
  if (!isUuidParam(params.id)) return NextResponse.redirect(home, 302);

  const opp = await prisma.opportunity.findUnique({
    where: { id: params.id },
    select: { id: true, title: true, applicationUrl: true, status: true },
  });
  const target = opp?.status === "active" ? safeExternalUrl(opp.applicationUrl) : null;
  if (!opp || !target) return NextResponse.redirect(home, 302);

  const userAgent = req.headers.get("user-agent");
  if (!isBot(userAgent)) {
    await recordEvent({
      type: "apply_click",
      path: req.nextUrl.pathname,
      visitorId: req.cookies.get(VISITOR_COOKIE)?.value ?? null,
      opportunityId: opp.id,
      opportunityTitle: opp.title,
      referrer: referrerHost(req.headers.get("referer"), req.nextUrl.hostname),
      device: deviceFromUserAgent(userAgent),
    });
  }

  const res = NextResponse.redirect(target, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
