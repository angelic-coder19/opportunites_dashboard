// src/lib/opportunity-duplicates.ts
// Duplicate guard for admin create/edit. Scrapers use insertOpportunity's
// built-in check; this gives admins a clear 409 instead of a silent duplicate.

import { NextResponse } from "next/server";
import { opportunityDedupeKey } from "@/lib/dedupe";
import { findDuplicate } from "@/lib/scraper";

export async function checkAdminDuplicate(input: {
  title: string;
  institution: string;
  applicationUrl: string | null;
  excludeId?: string;
}): Promise<{ dedupeKey: string; conflict: NextResponse | null }> {
  const dedupeKey = opportunityDedupeKey(input.title, input.institution);
  const duplicate = await findDuplicate({
    source: "manual",
    dedupeKey,
    applicationUrl: input.applicationUrl,
    excludeId: input.excludeId,
    includeSameSourceUrl: true,
  });
  if (!duplicate) return { dedupeKey, conflict: null };

  return {
    dedupeKey,
    conflict: NextResponse.json(
      {
        error: `This looks like a duplicate of "${duplicate.title}" (same title and institution, or same application link). Edit that listing instead.`,
        duplicateId: duplicate.id,
      },
      { status: 409 }
    ),
  };
}
