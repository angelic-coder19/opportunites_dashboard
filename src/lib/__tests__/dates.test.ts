import { test } from "node:test";
import assert from "node:assert/strict";
import { campusToday, campusTodayIso, daysUntil, parseIsoDate } from "@/lib/dates";

test("campus date uses America/Chicago, not UTC", () => {
  // 2027-02-05 23:30 Central = 2027-02-06 05:30 UTC
  const lateEvening = new Date("2027-02-06T05:30:00Z");
  assert.equal(campusTodayIso(lateEvening), "2027-02-05");
  assert.equal(campusToday(lateEvening).toISOString(), "2027-02-05T00:00:00.000Z");
});

test("a deadline is still open (0 days) on its own day in the evening", () => {
  assert.equal(daysUntil("2027-02-05", new Date("2027-02-06T05:30:00Z")), 0);
  assert.equal(daysUntil("2027-02-04", new Date("2027-02-06T05:30:00Z")), -1);
  assert.equal(daysUntil("2027-02-15", new Date("2027-02-05T15:00:00Z")), 10);
});

test("parseIsoDate handles bad input", () => {
  assert.equal(parseIsoDate(null), null);
  assert.equal(parseIsoDate("rolling"), null);
  assert.equal(parseIsoDate("2027-02-05T10:00:00Z")?.toISOString(), "2027-02-05T00:00:00.000Z");
});
