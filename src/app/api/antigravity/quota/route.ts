import { NextRequest, NextResponse } from "next/server";
import { getAntigravityQuota } from "@/lib/antigravity-quota";

export async function GET(request: NextRequest) {
  const refresh = request.nextUrl.searchParams.get("refresh") === "1";
  const data = await getAntigravityQuota(refresh);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
}