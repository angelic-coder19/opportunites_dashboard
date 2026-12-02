// src/lib/dates.ts
// Calendar-date helpers anchored to the campus timezone.
//
// Deadlines are stored as Postgres DATE (Prisma returns them as UTC midnight).
// "Is this still open?" must be answered on the campus calendar: a deadline of
// Feb 5 stays open until midnight in Pine Bluff, not midnight UTC (6 PM local).

export const CAMPUS_TIME_ZONE = "America/Chicago";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Today's calendar date on campus as YYYY-MM-DD. */
export function campusTodayIso(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CAMPUS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Today's campus date as a Date at UTC midnight — directly comparable with
 * @db.Date columns (deadline < campusToday() ⇒ expired).
 */
export function campusToday(now: Date = new Date()): Date {
  return new Date(`${campusTodayIso(now)}T00:00:00.000Z`);
}

/** Parse the date part of an ISO string to UTC midnight, or null. */
export function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = value.match(ISO_DATE_RE);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole days from campus-today to the given YYYY-MM-DD (negative = past). */
export function daysUntil(deadlineIso: string | null, now: Date = new Date()): number | null {
  const deadline = parseIsoDate(deadlineIso);
  if (!deadline) return null;
  const today = campusToday(now);
  return Math.round((deadline.getTime() - today.getTime()) / 86_400_000);
}

/** YYYY-MM-DD for a Date (UTC calendar date — matches @db.Date round-trips). */
export function toIsoDate(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}
