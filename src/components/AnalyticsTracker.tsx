"use client";
// src/components/AnalyticsTracker.tsx
// Sends an anonymous page_view beacon on every client-side route change.
// Visitor identity is a random id in a first-party cookie (no personal data).

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  VISITOR_COOKIE,
  VISITOR_COOKIE_MAX_AGE,
  isTrackablePath,
  type ClientEventType,
} from "@/lib/analytics-shared";

function ensureVisitorCookie(): void {
  if (document.cookie.split("; ").some((c) => c.startsWith(`${VISITOR_COOKIE}=`))) return;
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${VISITOR_COOKIE}=${id}; Max-Age=${VISITOR_COOKIE_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
}

/** Fire-and-forget analytics event. Safe to call from any client component. */
export function trackEvent(type: ClientEventType, path = location.pathname, referrer?: string | null): void {
  try {
    if (!isTrackablePath(path)) return;
    ensureVisitorCookie();
    const body = JSON.stringify({ type, path, referrer: referrer ?? null });
    if (!navigator.sendBeacon?.("/api/track", body)) {
      void fetch("/api/track", { method: "POST", body, keepalive: true }).catch(() => {});
    }
  } catch {
    // Analytics must never affect the page.
  }
}

export default function AnalyticsTracker() {
  const pathname = usePathname();
  const lastTracked = useRef<string | null>(null);
  const isFirstView = useRef(true);

  useEffect(() => {
    if (!pathname || lastTracked.current === pathname) return; // dedupe StrictMode re-runs
    lastTracked.current = pathname;
    // Only the landing page view carries the external referrer.
    trackEvent("page_view", pathname, isFirstView.current ? document.referrer : null);
    isFirstView.current = false;
  }, [pathname]);

  return null;
}
