// src/lib/scraper/workday-mapping.ts
// Pure Workday → Opportunity mapping. No I/O, so it is shared by the server
// sync, the browser bridge import and unit tests.

import * as cheerio from "cheerio";
import type { ExtractedOpportunity } from "./index";
import { extractDeadlineFromRecord, extractDeadlineFromText } from "./date-utils";

export const WORKDAY_BASE_URL = "https://wd5.myworkday.com";
export const WORKDAY_TENANT = "uasys";
export const WORKDAY_SEARCH_PATH = `/${WORKDAY_TENANT}/internalapi/ccx/internalapi/talentMarketplace/v1/${WORKDAY_TENANT}/searchJobs`;
export const WORKDAY_JOBS_HUB_URL = `${WORKDAY_BASE_URL}/${WORKDAY_TENANT}/d/task/2998$42366.htmld`;
export const UAPB_INSTITUTION = "University of Arkansas at Pine Bluff";

const UAPB_SIGNALS = [
  "pine bluff",
  "uapb",
  "university of arkansas at pine bluff",
  "ua pine bluff",
];

interface WorkdayLocation {
  city?: string;
  state?: string;
  name?: string;
  descriptor?: string;
}

interface WorkdayOrg {
  name?: string;
  descriptor?: string;
}

export interface WorkdayJob {
  id?: string;
  jobRequisitionId?: string;
  referenceID?: string;
  title?: string;
  jobTitle?: string;
  postedDate?: string;
  postDate?: string;
  closingDate?: string;
  applicationDeadline?: string;
  primaryLocation?: WorkdayLocation;
  jobPrimaryLocation?: WorkdayLocation;
  jobAdditionalLocations?: WorkdayLocation[];
  businessSite?: { name?: string };
  workerSubType?: { descriptor?: string };
  supervisoryOrganization?: WorkdayOrg;
  organization?: WorkdayOrg;
  jobDescriptionFormatted?: string;
  jobDescription?: string;
  internalJobPosting?: { jobPostingUrl?: string };
  jobPosting?: { instanceId?: string };
  externalJobPostingUrl?: string;
  applyUrl?: string;
  jobType?: { name?: string; descriptor?: string };
  employmentType?: { descriptor?: string };
  jobTimeType?: { descriptor?: string };
  category?: { name?: string };
  categories?: Array<{ name?: string }>;
  jobFamilies?: Array<{ descriptor?: string; name?: string }>;
}

export interface WorkdaySearchResponse {
  total?: number;
  data?: unknown[];
  jobs?: unknown[];
  jobPostings?: unknown[];
  results?: unknown[];
}

/** Unwraps the `jobPostingAnchor` envelope and aliases renamed fields. */
export function normalizeWorkdayJob(raw: unknown): WorkdayJob | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const job = (item.jobPostingAnchor ?? item) as WorkdayJob;
  if (!job || typeof job !== "object") return null;

  const primary = job.jobPrimaryLocation ?? job.primaryLocation;
  return {
    ...job,
    title: job.jobTitle ?? job.title,
    jobTitle: job.jobTitle ?? job.title,
    primaryLocation: primary,
    jobPrimaryLocation: primary,
    postedDate: job.postDate ?? job.postedDate,
  };
}

export function extractWorkdayJobs(body: WorkdaySearchResponse): WorkdayJob[] {
  const rawItems = body.data ?? body.jobs ?? body.jobPostings ?? body.results ?? [];
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map((item) => normalizeWorkdayJob(item))
    .filter((job): job is WorkdayJob => job !== null);
}

export function isUapbJob(job: WorkdayJob): boolean {
  const loc = (l?: WorkdayLocation) => [l?.city, l?.state, l?.name, l?.descriptor];
  const haystack = [
    ...loc(job.primaryLocation),
    ...loc(job.jobPrimaryLocation),
    ...(job.jobAdditionalLocations ?? []).flatMap(loc),
    job.workerSubType?.descriptor,
    job.businessSite?.name,
    job.referenceID,
    job.supervisoryOrganization?.name,
    job.supervisoryOrganization?.descriptor,
    job.organization?.name,
    job.organization?.descriptor,
    ...(job.jobFamilies ?? []).map((f) => f.descriptor ?? f.name),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return UAPB_SIGNALS.some((s) => haystack.includes(s));
}

export function workdayJobSourceId(job: WorkdayJob): string | null {
  const id = job.referenceID ?? job.jobRequisitionId ?? job.id;
  return id ? String(id).trim() || null : null;
}

function htmlToText(html: string, maxLength = 800): string {
  const text = cheerio
    .load(`<div>${html}</div>`)("div")
    .text()
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > maxLength * 0.8 ? lastSpace : maxLength)}…`;
}

function extractWorkdayDeadline(job: WorkdayJob): string | null {
  const fromRecord = extractDeadlineFromRecord(job as Record<string, unknown>);
  if (fromRecord) return fromRecord;
  for (const text of [job.jobDescription, job.jobDescriptionFormatted]) {
    const fromText = text ? extractDeadlineFromText(text) : null;
    if (fromText) return fromText;
  }
  return null;
}

function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export interface MappedWorkdayJob {
  sourceId: string;
  opportunity: ExtractedOpportunity;
}

/**
 * Maps one Workday job to an opportunity. Every Workday posting we import is a
 * UAPB position, so the category is always "On-campus job" — research-titled
 * positions (lab assistant, graduate assistant) are still on-campus jobs.
 */
export function mapWorkdayJob(job: WorkdayJob): MappedWorkdayJob | null {
  const title = (job.title ?? job.jobTitle ?? "").replace(/\s+/g, " ").trim();
  const sourceId = workdayJobSourceId(job);
  if (!title || !sourceId) return null;

  const rawHtml = job.jobDescriptionFormatted ?? job.jobDescription ?? "";
  const summary = rawHtml ? htmlToText(rawHtml) : `${title} at UAPB.`;

  const applicationUrl =
    [job.internalJobPosting?.jobPostingUrl, job.externalJobPostingUrl, job.applyUrl].find(
      isHttpUrl
    ) ?? WORKDAY_JOBS_HUB_URL;

  const tags = Array.from(
    new Set(
      [
        job.jobType?.descriptor ?? job.jobType?.name,
        job.employmentType?.descriptor,
        job.jobTimeType?.descriptor,
        job.workerSubType?.descriptor,
        job.category?.name,
        ...(job.categories ?? []).map((c) => c.name),
        ...(job.jobFamilies ?? []).map((f) => f.descriptor ?? f.name),
        "UAPB",
        "Workday",
      ]
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).slice(0, 10);

  return {
    sourceId,
    opportunity: {
      title,
      institution: UAPB_INSTITUTION,
      summary,
      deadline: extractWorkdayDeadline(job),
      applicationUrl,
      contactEmail: null,
      citizenshipReq: null,
      levels: null,
      tags,
      category: "On-campus job",
    },
  };
}
