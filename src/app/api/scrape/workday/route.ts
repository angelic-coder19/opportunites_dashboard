// GET /api/scrape/workday — daily Vercel Cron (CRON_SECRET protected).
// Never errors just because Workday isn't connected or uses the browser
// bridge: those return 200 with `ran: false`, so cron logs stay meaningful.

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { runWorkdayScraper } from "@/lib/scraper/workday";
import { ConcurrentRunError } from "@/lib/scraper";
import { isAuthorizedCron } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const result = await runWorkdayScraper();
    if (result.status === "success") revalidatePath("/");
    return NextResponse.json({
      ...result,
      ok: result.status === "success",
      ran: result.status === "success" || result.status === "auth_error",
      needsReconnect: result.status === "auth_error",
    });
  } catch (error) {
    if (error instanceof ConcurrentRunError) {
      return NextResponse.json({ ok: true, ran: false, message: error.message });
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron/workday]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
