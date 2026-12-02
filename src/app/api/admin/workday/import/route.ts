// POST /api/admin/workday/import  (admin only)
// Imports a JSON file exported by the browser script when its direct upload
// was blocked. The admin UI sends the file in chunks, same protocol as the bridge.

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { ConcurrentRunError } from "@/lib/scraper";
import { WorkdayImportError, ingestWorkdayChunk } from "@/lib/scraper/workday";
import { WorkdayChunkSchema } from "@/lib/validation/workday";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const parsed = WorkdayChunkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid upload." }, { status: 400 });
  }

  try {
    const result = await ingestWorkdayChunk(parsed.data);
    if (result.finished) revalidatePath("/");
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof ConcurrentRunError || error instanceof WorkdayImportError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 409 });
    }
    console.error("[admin/workday/import]", error);
    return NextResponse.json({ ok: false, message: "Import failed on the server." }, { status: 500 });
  }
}
