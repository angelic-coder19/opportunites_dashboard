// POST /api/admin/workday/sync  (admin only) — server-side sync with the stored session.

import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { runWorkdayScraper } from "@/lib/scraper/workday";
import { ConcurrentRunError } from "@/lib/scraper";

export const maxDuration = 300;

export async function POST() {
  try {
    const result = await runWorkdayScraper();
    if (result.status === "success") revalidatePath("/");
    const httpStatus = result.status === "auth_error" ? 401 : result.status === "success" ? 200 : 409;
    return NextResponse.json({ ok: result.status === "success", ...result }, { status: httpStatus });
  } catch (error) {
    if (error instanceof ConcurrentRunError) {
      return NextResponse.json({ ok: false, status: "busy", message: error.message }, { status: 409 });
    }
    console.error("[admin/workday/sync]", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ ok: false, status: "error", message }, { status: 500 });
  }
}
