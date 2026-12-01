import { NextResponse } from "next/server";

// Temporary sportsbook suspension. Stop requests before any odds Redis work.
export function proxy(request) {
  if (request.nextUrl.pathname.startsWith("/api/odds")) {
    return NextResponse.json({ ok: false, error: "AVHL Sportsbook is temporarily suspended." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.redirect(new URL("/sportsbook-paused", request.url));
}

export const config = { matcher: ["/odds/:path*", "/api/odds/:path*"] };
