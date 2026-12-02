// POST /api/workday/bridge
// Public endpoint called by the console script running on wd5.myworkday.com.
// Authorized by the short-lived sync code from /api/admin/workday/bridge-code.
// Jobs arrive in chunks; the final chunk closes the import (see workday.ts).

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { ConcurrentRunError } from "@/lib/scraper";
import {
  WorkdayAuthError,
  WorkdayImportError,
  ingestWorkdayBridgeChunk,
} from "@/lib/scraper/workday";
import { WorkdayChunkSchema } from "@/lib/validation/workday";

export const maxDuration = 300;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "https://wd5.myworkday.com",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
};

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: CORS_HEADERS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const code = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!code) return reply({ ok: false, message: "Missing sync code." }, 401);

  const parsed = WorkdayChunkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return reply({ ok: false, message: "Malformed upload from the sync script." }, 400);
  }

  try {
    const { jobs, final, complete } = parsed.data;
    const result = await ingestWorkdayBridgeChunk(code, { jobs, final, complete });
    if (result.finished) revalidatePath("/");
    return reply({ ok: true, ...result });
  } catch (error) {
    if (error instanceof WorkdayAuthError) return reply({ ok: false, message: error.message }, 401);
    if (error instanceof ConcurrentRunError) return reply({ ok: false, message: error.message }, 409);
    if (error instanceof WorkdayImportError) return reply({ ok: false, message: error.message }, 409);
    console.error("[workday/bridge]", error);
    return reply({ ok: false, message: "Import failed on the server. Check the logs and try again." }, 500);
  }
}
