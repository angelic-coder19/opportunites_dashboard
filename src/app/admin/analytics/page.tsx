// src/app/admin/analytics/page.tsx
// Anonymous usage analytics: visits, apply clicks, and per-opportunity performance.

import Link from "next/link";
import { getAnalyticsReport, parseRange, RANGE_OPTIONS } from "@/lib/analytics-report";
import { opportunityPublicPath } from "@/lib/opportunity-url";
import DailyBarChart from "./_components/DailyBarChart";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analytics | UAPB Admin" };

function pct(numerator: number, denominator: number): string {
  if (denominator === 0) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5">
      <p className="font-heading text-[10px] uppercase tracking-widest text-gray-500">{label}</p>
      <p className="font-display mt-1 text-4xl tracking-wide text-black">{value}</p>
      {hint && <p className="font-body mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

const th = "font-heading pb-2 pr-4 text-[10px] uppercase tracking-widest text-gray-400";
const td = "py-2 pr-4 tabular-nums";

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: { days?: string };
}) {
  const range = parseRange(searchParams.days);
  const report = await getAnalyticsReport(range);
  const { totals } = report;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl tracking-widest uppercase text-black">Analytics</h1>
          <p className="font-body mt-1 text-sm text-gray-500">
            Anonymous visits and apply clicks on the public dashboard. No names, emails or IP addresses are stored.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {RANGE_OPTIONS.map((d) => (
            <Link
              key={d}
              href={`/admin/analytics?days=${d}`}
              className={`font-heading rounded-lg px-3 py-1.5 text-[10px] uppercase tracking-widest ${
                d === range ? "bg-[#efa522] text-black" : "border border-gray-200 bg-white text-gray-600 hover:border-gray-300"
              }`}
            >
              {d} days
            </Link>
          ))}
          <a
            href={`/api/admin/analytics/export?days=${range}`}
            className="font-heading rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[10px] uppercase tracking-widest text-gray-600 hover:border-[#efa522]"
          >
            Export CSV
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Visitors" value={totals.visitors.toLocaleString()} hint={`${totals.pageViews.toLocaleString()} page views`} />
        <Stat label="Apply clicks" value={totals.applyClicks.toLocaleString()} hint={`${totals.applicants.toLocaleString()} unique students`} />
        <Stat label="Visitor → applicant" value={pct(totals.applicants, totals.visitors)} hint="Visitors who clicked Apply at least once" />
        <Stat label="Shares" value={totals.shares.toLocaleString()} hint="Opportunities shared from the site" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <DailyBarChart title="Visitors per day" unit="visitors" points={report.daily.map((d) => ({ day: d.day, value: d.visitors }))} />
        <DailyBarChart title="Apply clicks per day" unit="apply clicks" points={report.daily.map((d) => ({ day: d.day, value: d.applyClicks }))} />
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white p-5">
        <h2 className="font-heading mb-3 text-[11px] uppercase tracking-widest text-gray-600">Opportunity performance</h2>
        {report.topOpportunities.length === 0 ? (
          <p className="font-body text-sm text-gray-500">No opportunity activity in this period yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className={th}>Opportunity</th>
                  <th className={`${th} text-right`}>Views</th>
                  <th className={`${th} text-right`}>Apply clicks</th>
                  <th className={`${th} text-right`}>Unique applicants</th>
                  <th className={`${th} text-right`}>Click rate</th>
                  <th className={`${th} text-right`}>Shares</th>
                </tr>
              </thead>
              <tbody className="font-body text-sm text-gray-700">
                {report.topOpportunities.map((o) => (
                  <tr key={`${o.opportunityId ?? ""}${o.title}`} className="border-b border-gray-50">
                    <td className="py-2 pr-4">
                      {o.opportunityId && o.stillListed ? (
                        <Link href={opportunityPublicPath(o.opportunityId, o.title)} target="_blank" className="hover:text-[#c47d0a]">
                          {o.title}
                        </Link>
                      ) : (
                        <span>
                          {o.title} <span className="text-xs text-gray-400">(no longer listed)</span>
                        </span>
                      )}
                    </td>
                    <td className={`${td} text-right`}>{o.views}</td>
                    <td className={`${td} text-right font-semibold`}>{o.applyClicks}</td>
                    <td className={`${td} text-right`}>{o.applicants}</td>
                    <td className={`${td} text-right`}>{pct(o.applyClicks, o.views)}</td>
                    <td className={`${td} text-right`}>{o.shares}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="font-body mt-2 text-xs text-gray-400">
              Views count opportunity detail pages; apply clicks also come from cards on the main list, so click rate can exceed 100%.
            </p>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="font-heading mb-3 text-[11px] uppercase tracking-widest text-gray-600">Where visitors come from</h2>
          {report.referrers.length === 0 ? (
            <p className="font-body text-sm text-gray-500">Mostly direct visits (links, bookmarks, email) so far.</p>
          ) : (
            <table className="w-full text-left font-body text-sm text-gray-700">
              <tbody>
                {report.referrers.map((r) => (
                  <tr key={r.host} className="border-b border-gray-50">
                    <td className="py-2 pr-4">{r.host}</td>
                    <td className={`${td} text-right`}>{r.visitors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="font-heading mb-3 text-[11px] uppercase tracking-widest text-gray-600">Devices</h2>
          {report.devices.length === 0 ? (
            <p className="font-body text-sm text-gray-500">No visits recorded yet.</p>
          ) : (
            <table className="w-full text-left font-body text-sm text-gray-700">
              <tbody>
                {report.devices.map((d) => (
                  <tr key={d.device} className="border-b border-gray-50">
                    <td className="py-2 pr-4 capitalize">{d.device}</td>
                    <td className={`${td} text-right`}>{d.visitors}</td>
                    <td className={`${td} w-16 text-right text-gray-400`}>{pct(d.visitors, totals.visitors)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
