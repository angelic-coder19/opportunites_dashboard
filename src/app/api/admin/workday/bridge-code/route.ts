// GET /api/admin/workday/bridge-code
// Issues a sync code and the console script that uses it (admin only).

import { NextRequest, NextResponse } from "next/server";
import { createWorkdayBridgeCode } from "@/lib/scraper/workday";
import { WORKDAY_SEARCH_PATH } from "@/lib/scraper/workday-mapping";
import { buildWorkdayBridgeScript } from "@/lib/workday-bridge-script";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { code, expiresAt } = await createWorkdayBridgeCode();
  const bridgeUrl = new URL("/api/workday/bridge", req.nextUrl.origin).toString();
  return NextResponse.json({
    ok: true,
    expiresAt,
    bridgeUrl,
    script: buildWorkdayBridgeScript(bridgeUrl, code, WORKDAY_SEARCH_PATH),
  });
}
