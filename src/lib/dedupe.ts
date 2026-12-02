// src/lib/dedupe.ts
// Duplicate detection shared by scrapers, the admin API and maintenance.
// Pure functions only — safe to import anywhere (and unit tested).

/** Lowercase, strip accents/punctuation, collapse whitespace. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Fingerprint for "the same opportunity": normalized title + institution.
 * Two listings with the same fingerprint are treated as duplicates.
 */
export function opportunityDedupeKey(title: string, institution: string): string {
  return `${normalizeText(title)}|${normalizeText(institution)}`;
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|source$)/i;

/**
 * Canonical form of a URL for equality checks: lowercase host, no "www.",
 * no hash, no tracking params, no trailing slash, http→https.
 * Returns null for unparseable input.
 */
export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.protocol = "https:";
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  url.hash = "";
  for (const key of Array.from(url.searchParams.keys())) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  const out = url.toString();
  return out.endsWith("/") ? out.slice(0, -1) : out;
}

/**
 * Raw spellings of a URL that may already be stored in the DB, so equality
 * lookups catch "https://x.org/a" vs "http://www.x.org/a/".
 */
export function urlVariants(raw: string | null | undefined): string[] {
  const canonical = normalizeUrl(raw);
  if (!canonical) return [];
  const u = new URL(canonical);
  const pathAndQuery = `${u.pathname === "/" ? "" : u.pathname}${u.search}`;
  const variants = new Set<string>([raw!.trim()]);
  for (const scheme of ["https://", "http://"]) {
    for (const host of [u.host, `www.${u.host}`]) {
      variants.add(`${scheme}${host}${pathAndQuery}`);
      variants.add(`${scheme}${host}${pathAndQuery}/`);
      if (!u.search && pathAndQuery === "") variants.add(`${scheme}${host}/`);
    }
  }
  return Array.from(variants);
}

export interface DedupeCandidate {
  id: string;
  source: string;
  status: string;
  isFeatured: boolean;
  applicationUrl: string | null;
  deadline: Date | null;
  createdAt: Date;
}

const SOURCE_PRIORITY: Record<string, number> = {
  manual: 0,
  faculty: 1,
  scrape_colorstack: 2,
  scrape_pathways: 3,
  scrape_reufinder: 4,
  scrape_workday: 5,
};

/**
 * Picks which row of a duplicate group to keep: active > curated (manual)
 * > featured > has apply link > has deadline > oldest.
 */
export function pickRowToKeep<T extends DedupeCandidate>(rows: T[]): T {
  return [...rows].sort((a, b) => {
    const score = (r: T): Array<number> => [
      r.status === "active" ? 0 : 1,
      SOURCE_PRIORITY[r.source] ?? 9,
      r.isFeatured ? 0 : 1,
      r.applicationUrl ? 0 : 1,
      r.deadline ? 0 : 1,
      r.createdAt.getTime(),
    ];
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < sa.length; i++) {
      if (sa[i] !== sb[i]) return sa[i] - sb[i];
    }
    return a.id.localeCompare(b.id);
  })[0];
}
