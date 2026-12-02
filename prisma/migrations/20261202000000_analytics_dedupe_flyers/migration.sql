-- Opportunities: flyer image, cross-source dedupe fingerprint, last-seen tracking
ALTER TABLE "opportunities"
  ADD COLUMN "image_url" TEXT,
  ADD COLUMN "dedupe_key" TEXT,
  ADD COLUMN "last_seen_at" TIMESTAMP(3);

-- Start every existing scraped row with a fresh grace period. Using
-- updated_at would mark rows that are still listed (but unchanged for weeks)
-- as stale and delete them on the first maintenance run.
-- dedupe_key is backfilled by application maintenance (src/lib/dedupe.ts owns
-- the normalization so SQL and TS can never disagree).
UPDATE "opportunities" SET "last_seen_at" = CURRENT_TIMESTAMP WHERE "source" <> 'manual';

CREATE INDEX "opportunities_dedupe_key_idx" ON "opportunities"("dedupe_key");

-- Analytics events
CREATE TABLE "analytics_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" TEXT NOT NULL,
    "path" TEXT,
    "visitor_id" TEXT,
    "opportunity_id" UUID,
    "opportunity_title" TEXT,
    "referrer" TEXT,
    "device" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "analytics_events_type_created_at_idx" ON "analytics_events"("type", "created_at");
CREATE INDEX "analytics_events_opportunity_id_idx" ON "analytics_events"("opportunity_id");
CREATE INDEX "analytics_events_created_at_idx" ON "analytics_events"("created_at");

ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_opportunity_id_fkey"
  FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Curated listing: MHI SUMMER 2027 (UNC McAllister Heart Institute), forwarded
-- by the Office of Research and Graduate Education on 2026-11-24.
-- source_id makes this idempotent; it is skipped if an admin already added it.
INSERT INTO "opportunities" (
  "title", "institution", "summary", "category", "deadline", "date_posted",
  "application_url", "contact_email", "tags", "source", "source_url", "source_id",
  "image_url", "dedupe_key", "status", "is_featured", "updated_at"
)
SELECT
  'MHI SUMMER Cardiovascular Research Program 2027',
  'University of North Carolina at Chapel Hill',
  $mhi$MHI SUMMER (Summer Undergraduate Mentoring & Meaningful Experiences in Research) is a 10-week, hands-on cardiovascular research program at the UNC McAllister Heart Institute in Chapel Hill, NC, running May 17 – July 26, 2027. Five undergraduates are selected to carry out a mentored, hypothesis-driven project in cardiac, vascular, or molecular cardiovascular science.

What you get:
• $6,000 stipend, plus a $3,000 allowance to present at the AHA Basic Cardiovascular Sciences (BCVS) Scientific Sessions in Boston, MA (July 19–22, 2027)
• Daily work in a UNC research lab and weekly one-on-one meetings with your mentor
• Training in experimental design, data analysis, and scientific communication
• Weekly journal club and a career development series (CV, elevator pitch, next steps)

Who should apply: rising juniors, rising seniors, and recent graduates — especially students with limited access to research opportunities.

Applications close February 5, 2027. Questions: mhisummer@unc.edu · Program website: https://tarheels.live/mhisummer/$mhi$,
  'Off-campus summer research program',
  DATE '2027-02-05',
  DATE '2026-11-24',
  'https://tarheels.live/mhisummer/the-application/',
  'mhisummer@unc.edu',
  ARRAY['Cardiovascular', 'Biomedical Research', 'Paid Stipend', 'Travel Funded', 'Rising Juniors & Seniors', 'Recent Graduates', 'McAllister Heart Institute']::TEXT[],
  'manual',
  'https://tarheels.live/mhisummer/',
  'curated:mhi-summer-2027',
  '/images/opportunities/mhi-summer-2027.jpg',
  'mhi summer cardiovascular research program 2027|university of north carolina at chapel hill',
  'active',
  true,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "opportunities"
  WHERE "source_id" = 'curated:mhi-summer-2027'
     OR ("title" ILIKE '%MHI SUMMER%' AND "institution" ILIKE '%Chapel Hill%')
);
