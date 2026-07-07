import { NextRequest, NextResponse } from "next/server";
import { geocodePlace } from "@/lib/geo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Resolve a free-text place ("Los Angeles", "France", "Golden Gate Bridge")
// into a bounding box for the advanced search.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q");
  if (!q) return NextResponse.json({ error: "missing q" }, { status: 400 });
  const g = await geocodePlace(q).catch(() => null);
  if (!g) return NextResponse.json({ error: "no match" }, { status: 404 });
  return NextResponse.json(g);
}
