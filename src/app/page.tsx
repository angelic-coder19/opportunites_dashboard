// src/app/page.tsx
// Server Component — fetches opportunities directly from Neon via Prisma.
// No "use client" here: this runs on the server at request time.

import type { Opportunity as DbOpportunity } from "@/generated/prisma";

import { prisma } from "@/lib/prisma";
import { Opportunity } from "@/types";
import DashboardClient from "@/components/DashboardClient";
import { runMaintenanceIfDue } from "@/lib/purge-opportunities";
import { campusToday, toIsoDate } from "@/lib/dates";

export const revalidate = 60; // ISR: rebuild this page at most once per minute

async function getOpportunities(): Promise<Opportunity[]> {
  // Throttled (hourly) cleanup so expired/stale rows are deleted even if the
  // daily cron is not configured. Never throws.
  await runMaintenanceIfDue();

  const today = campusToday(); // deadlines close at midnight campus time

  const rows = await prisma.opportunity.findMany({
    where: {
      status: "active",
      // Exclude past-deadline rows. Null deadline = open-ended, always shown.
      OR: [
        { deadline: null },
        { deadline: { gte: today } },
      ],
    },
    orderBy: [
      { isFeatured: "desc" }, // featured listings appear first
      { deadline: "asc" },    // then soonest deadline first
      { createdAt: "desc" },
    ],
  });

  // Map Prisma rows → the Opportunity interface the components expect.
  // Prisma returns Date objects; the interface uses ISO strings.
  return rows.map((row: DbOpportunity) => ({
    id: row.id,
    title: row.title,
    institution: row.institution,
    summary: row.summary,
    category: row.category as Opportunity["category"],
    deadline: toIsoDate(row.deadline),
    datePosted: toIsoDate(row.datePosted),
    applicationUrl: row.applicationUrl ?? "",
    contactEmail: row.contactEmail ?? undefined,
    contactPhone: row.contactPhone ?? undefined,
    tags: row.tags,
  }));
}

export default async function DashboardPage() {
  const opportunities = await getOpportunities();

  return <DashboardClient opportunities={opportunities} />;
}