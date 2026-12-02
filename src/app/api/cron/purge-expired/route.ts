// GET|POST /api/cron/purge-expired
// Daily cleanup (Vercel Cron): expired, invalid, stale and duplicate
// opportunities, plus old analytics events. See src/lib/purge-opportunities.ts.

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { runOpportunityMaintenance } from "@/lib/purge-opportunities";
import { isAuthorizedCron } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runOpportunityMaintenance();
    revalidatePath("/");
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron/purge-expired]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
