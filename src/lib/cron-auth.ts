// src/lib/cron-auth.ts
// Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. In production the
// secret is mandatory; in development an unset secret allows local testing.

import type { NextRequest } from "next/server";
import { safeStringEqual } from "@/lib/auth";

export function isAuthorizedCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const header = req.headers.get("authorization") ?? "";
  return safeStringEqual(header, `Bearer ${secret}`);
}
