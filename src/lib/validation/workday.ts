// src/lib/validation/workday.ts
import { z } from "zod";
import { MAX_JOBS_PER_CHUNK } from "@/lib/scraper/workday";

/** One chunk of raw Workday jobs from the browser bridge or a JSON upload. */
export const WorkdayChunkSchema = z.object({
  importId: z.string().uuid().nullable().optional(),
  jobs: z.array(z.unknown()).max(MAX_JOBS_PER_CHUNK),
  final: z.boolean().default(true),
  complete: z.boolean().default(false),
});

export type WorkdayChunkInput = z.infer<typeof WorkdayChunkSchema>;
