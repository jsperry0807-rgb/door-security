import { NextResponse } from "next/server";

import { guarded, requirePermission } from "@/lib/authz";
import { getReportSummary, resolveDateRange } from "@/lib/reports";

/**
 * `GET /api/reports/summary` — dashboard KPIs plus per-door aggregates.
 *
 * Requires `reports:read`; `guarded` converts a missing session into a `401`
 * and a missing capability into a `403` JSON body instead of a `500`.
 *
 * Query parameters: optional `from` and `to` local dates (`YYYY-MM-DD`).
 * `resolveDateRange` normalises them, defaults to the last 7 days, and swaps
 * reversed values, so the echoed range is always valid.
 *
 * @param request - Supplies the `from`/`to` query parameters.
 * @returns `200` JSON `{ range, kpis, doors }`, or `401`/`403` JSON when
 *   authorization fails.
 */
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
