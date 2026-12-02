import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceFromUserAgent, isBot, referrerHost, sanitizeVisitorId } from "@/lib/analytics";
import { isTrackablePath } from "@/lib/analytics-shared";
import { fillDays } from "@/lib/analytics-report";
import { getDaysRemaining } from "@/lib/utils";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36";

test("bots and link-preview crawlers are not counted", () => {
  assert.ok(isBot("Googlebot/2.1"));
  assert.ok(isBot("WhatsApp/2.23"));
  assert.ok(isBot(null));
  assert.ok(!isBot(CHROME));
});

test("device classification", () => {
  assert.equal(deviceFromUserAgent(IPHONE), "mobile");
  assert.equal(deviceFromUserAgent(CHROME), "desktop");
  assert.equal(deviceFromUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0)"), "tablet");
});

test("referrers reduce to host and drop self-referrals", () => {
  assert.equal(referrerHost("https://www.instagram.com/p/xyz?igsh=1", "dash.uapb.edu"), "instagram.com");
  assert.equal(referrerHost("https://dash.uapb.edu/opportunity/x", "dash.uapb.edu"), null);
  assert.equal(referrerHost("garbage"), null);
});

test("visitor ids are validated", () => {
  assert.equal(sanitizeVisitorId("3f1c2a9e-1b2c-4d5e-8f90-123456789abc"), "3f1c2a9e-1b2c-4d5e-8f90-123456789abc");
  assert.equal(sanitizeVisitorId("<script>"), null);
});

test("admin and API paths are never tracked", () => {
  assert.ok(isTrackablePath("/"));
  assert.ok(isTrackablePath("/opportunity/mhi-summer-1234abcd"));
  assert.ok(!isTrackablePath("/admin/analytics"));
  assert.ok(!isTrackablePath("/api/track"));
});

test("fillDays returns one entry per campus day, oldest first", () => {
  const days = fillDays(7, new Date("2026-12-02T12:00:00Z"));
  assert.equal(days.length, 7);
  assert.equal(days[0], "2026-11-26");
  assert.equal(days[6], "2026-12-02");
});

test("getDaysRemaining is not off by one for US visitors", () => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  assert.equal(getDaysRemaining(today), 0);
  assert.equal(getDaysRemaining(null), null);
});
