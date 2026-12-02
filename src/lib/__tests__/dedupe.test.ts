import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUrl, opportunityDedupeKey, pickRowToKeep, urlVariants } from "@/lib/dedupe";

test("dedupe key ignores case, punctuation, accents and &", () => {
  assert.equal(
    opportunityDedupeKey("MHI SUMMER: Cardiovascular Research Program 2027", "University of North Carolina at Chapel Hill"),
    opportunityDedupeKey("mhi summer – cardiovascular research program 2027 ", "UNIVERSITY OF NORTH CAROLINA AT CHAPEL HILL")
  );
  assert.equal(opportunityDedupeKey("R&D Intern", "Café U"), "r and d intern|cafe u");
});

test("dedupe key used by the MHI SUMMER migration matches the TS normalizer", () => {
  assert.equal(
    opportunityDedupeKey("MHI SUMMER Cardiovascular Research Program 2027", "University of North Carolina at Chapel Hill"),
    "mhi summer cardiovascular research program 2027|university of north carolina at chapel hill"
  );
});

test("normalizeUrl canonicalizes scheme, www, trailing slash and tracking params", () => {
  assert.equal(
    normalizeUrl("http://www.Example.org/apply/?utm_source=x&b=2&a=1#top"),
    "https://example.org/apply?a=1&b=2"
  );
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
  assert.equal(normalizeUrl("not a url"), null);
});

test("urlVariants covers stored spellings", () => {
  const v = urlVariants("https://tarheels.live/mhisummer/the-application/");
  assert.ok(v.includes("https://tarheels.live/mhisummer/the-application/"));
  assert.ok(v.includes("http://www.tarheels.live/mhisummer/the-application"));
});

test("pickRowToKeep prefers active, curated, featured rows", () => {
  const base = { status: "active", isFeatured: false, applicationUrl: "https://x", deadline: null, createdAt: new Date(0) };
  const keep = pickRowToKeep([
    { ...base, id: "a", source: "scrape_pathways" },
    { ...base, id: "b", source: "manual" },
    { ...base, id: "c", source: "manual", status: "archived" },
  ]);
  assert.equal(keep.id, "b");
});
