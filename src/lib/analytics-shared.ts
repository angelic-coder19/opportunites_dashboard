// src/lib/analytics-shared.ts
// Constants shared by the browser tracker and the server. No server imports.

/** First-party cookie holding a random, anonymous visitor id. */
export const VISITOR_COOKIE = "uapb_vid";
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

export const CLIENT_EVENT_TYPES = ["page_view", "share"] as const;
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];
export type AnalyticsEventType = ClientEventType | "apply_click";

/** Paths that are never tracked (admin console, APIs, Next internals). */
export function isTrackablePath(path: string): boolean {
  return !/^\/(admin|api|_next)(\/|$)/.test(path);
}
