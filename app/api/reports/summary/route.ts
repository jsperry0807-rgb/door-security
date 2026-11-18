import { NextResponse } from "next/server";

import { guarded, requirePermission } from "@/lib/authz";
import { getReportSummary, resolveDateRange } from "@/lib/reports";

/** Requires `reports:read`. A reporter without it gets 403, not an empty list. */
export async function GET(request: Request): Promise<Response> {
  return guarded(async () => {
    await requirePermission("reports:read");

    const url = new URL(request.url);
    const range = resolveDateRange({
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });

    const summary = await getReportSummary(range);

    return NextResponse.json({
      range: {
        from: range.from,
        to: range.to,
        startUtc: range.start.toISOString(),
        endUtc: range.end.toISOString(),
        days: range.days,
      },
      kpis: summary.kpis,
      doors: summary.doors,
    });
  });
}
