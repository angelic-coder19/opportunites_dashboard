import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WORKDAY_JOBS_HUB_URL,
  extractWorkdayJobs,
  isUapbJob,
  mapWorkdayJob,
  normalizeWorkdayJob,
} from "@/lib/scraper/workday-mapping";
import { parseWorkdayCurl } from "@/lib/workday-curl";
import { buildWorkdayBridgeScript } from "@/lib/workday-bridge-script";

const uapbJob = {
  jobPostingAnchor: {
    referenceID: "R-12345",
    jobTitle: "  Research   Lab Assistant ",
    jobPrimaryLocation: { descriptor: "UAPB - Pine Bluff, AR" },
    jobDescriptionFormatted: "<p>Assist with experiments.</p><p>Closing Date: 03/15/2099</p>",
    jobType: { descriptor: "Student Worker" },
  },
};

test("unwraps jobPostingAnchor and recognises UAPB postings", () => {
  const job = normalizeWorkdayJob(uapbJob)!;
  assert.equal(job.referenceID, "R-12345");
  assert.ok(isUapbJob(job));
  assert.ok(!isUapbJob(normalizeWorkdayJob({ jobTitle: "Clerk", jobPrimaryLocation: { descriptor: "UA Little Rock" } })!));
});

test("maps to an on-campus job with deadline, tags and fallback link", () => {
  const mapped = mapWorkdayJob(normalizeWorkdayJob(uapbJob)!)!;
  assert.equal(mapped.sourceId, "R-12345");
  assert.equal(mapped.opportunity.title, "Research Lab Assistant");
  assert.equal(mapped.opportunity.category, "On-campus job"); // never "off-campus research"
  assert.equal(mapped.opportunity.deadline, "2099-03-15");
  assert.equal(mapped.opportunity.applicationUrl, WORKDAY_JOBS_HUB_URL);
  assert.deepEqual(mapped.opportunity.tags, ["Student Worker", "UAPB", "Workday"]);
});

test("ignores unusable records and non-http apply URLs", () => {
  assert.equal(mapWorkdayJob({ jobTitle: "No id" }), null);
  const mapped = mapWorkdayJob({ id: "1", jobTitle: "X", applyUrl: "javascript:alert(1)" })!;
  assert.equal(mapped.opportunity.applicationUrl, WORKDAY_JOBS_HUB_URL);
});

test("extractWorkdayJobs tolerates response shape changes", () => {
  assert.equal(extractWorkdayJobs({ data: [uapbJob, null, 5] }).length, 1);
  assert.equal(extractWorkdayJobs({ jobPostings: [uapbJob] }).length, 1);
  assert.equal(extractWorkdayJobs({ data: "oops" as unknown as unknown[] }).length, 0);
});

test("parses a DevTools cURL for the session token and cookie", () => {
  const curl = `curl 'https://wd5.myworkday.com/uasys/internalapi/x/searchJobs?offset=0' \\
  -H 'session-secure-token: abc123' \\
  -H 'x-workday-client: 2026.1' \\
  -b 'wd-browser-id=1; PLAY_SESSION=2'`;
  const parsed = parseWorkdayCurl(curl);
  assert.equal(parsed.token, "abc123");
  assert.equal(parsed.workdayClient, "2026.1");
  assert.equal(parsed.cookie, "wd-browser-id=1; PLAY_SESSION=2");
});

test("bridge script is valid JavaScript with the code embedded safely", () => {
  const script = buildWorkdayBridgeScript("https://example.test/api/workday/bridge", 'a"b', "/uasys/searchJobs");
  assert.doesNotThrow(() => new Function(`return async () => { ${script} }`));
  assert.ok(script.includes(JSON.stringify('a"b')));
  assert.ok(script.includes("XMLHttpRequest"));
});
