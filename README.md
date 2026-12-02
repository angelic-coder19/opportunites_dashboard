# UAPB Opportunities Dashboard

A centralized directory for UAPB students to discover on-campus and off-campus summer research opportunities, built for the **Office of Research, Innovation & Economic Development (RIED)**.

## Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 14 (App Router, `src/app`) |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS — utility classes only |
| Data | Local JSON mock (`src/data/opportunities.json`) |
| Icons | lucide-react |

## Folder Structure

```
src/
├── app/
│   ├── layout.tsx          ← Global layout: Navbar, hero banner, Footer
│   ├── page.tsx            ← Smart container: state, filtering logic
│   └── globals.css         ← Tailwind directives + brand tokens
├── components/
│   ├── OpportunityCard.tsx ← Individual program card (accessible)
│   ├── SearchAndFilter.tsx ← Search input + category toggles
│   ├── CountdownBadge.tsx  ← Live "X Days Left" badge
│   └── EmptyState.tsx      ← Shown when no results match
├── data/
│   └── opportunities.json  ← Mock dataset (6 opportunities)
├── lib/
│   └── utils.ts            ← Date helpers, search matcher
└── types/
    └── index.ts            ← TypeScript interfaces
```

## Getting Started

```bash
npm install
npm run db:start                 # local Postgres (Docker)
npx prisma migrate deploy        # apply migrations
npm run dev
```

Checks:

```bash
npm run typecheck
npm test                         # unit tests (node:test via tsx, no DB needed)
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

#### Adding Opportunities

Use the admin console at `/admin` (Opportunities → New). Optional fields include a
**flyer image URL** (full URL or a path under `public/`, e.g.
`/images/opportunities/mhi-summer-2027.jpg`), shown on the opportunity page.
The admin API refuses duplicates (same title + institution, or same apply link).

## Data lifecycle (no stale listings)

`src/lib/purge-opportunities.ts` runs daily via `/api/cron/purge-expired` and, at most
hourly, on public page renders (so it still runs if the cron is not configured):

- **Expired** — deadline before today on the campus calendar (America/Chicago) → deleted.
- **Stale** — scraped rows with no deadline, not seen by their source for 45 days
  *and* the source has had a successful run since → deleted. A disconnected scraper
  never wipes its listings.
- **Duplicates** — same normalized title + institution across sources → best row kept
  (curated > featured > has link/deadline). Scrapers also skip duplicates on insert,
  including the same apply URL spelled differently.
- **Workday** — after each complete sync, postings no longer on Workday are removed.

## Workday sync

Admin → Scrapers → Workday → **Generate sync script**, paste it in the DevTools
console on Workday Jobs Hub. It captures Workday's own request (fetch or XHR),
fetches every page with retries, and uploads in chunks. If Workday blocks the upload,
it downloads a JSON file to import with **Upload file**. Pasting a searchJobs cURL
additionally enables the daily server sync while that session lasts.

## Analytics

`/admin/analytics` shows visitors, page views, apply clicks, unique applicants,
per-opportunity performance, referrers and devices, with CSV export. Every Apply
button links to `/apply/:id`, which records the click and redirects. Tracking is
anonymous: a random first-party visitor id, no IPs, names or emails; bots are
filtered; events are kept 400 days.

que UUID string
- `title`, `institution`, `summary`
- `applicationUrl`, `datePosted`, `deadline` (YYYY-MM-DD)
- `category` — `"Off-campus summer research program"` or `"On-campus job"`
- `tags` — optional array of keyword strings

## Adding the UAPB Campus Image

In `src/app/layout.tsx`, find the comment `UAPB campus image placeholder` and replace the placeholder `<div>` with:

```tsx
import Image from "next/image";

<Image
  src="/images/uapb-campus.jpg"
  alt="UAPB Campus"
  fill
  className="object-cover opacity-60"
  priority
/>
```

Then place your image at `public/images/uapb-campus.jpg`.
