import { NextResponse } from "next/server";

import { guarded, requirePermission } from "@/lib/authz";
import { getDoorReport, resolveDateRange } from "@/lib/reports";

/**
 * `GET /api/reports/doors/:id` — range summary and paginated history for one
 * door.
 *
 * Requires `reports:read`. Path parameter `id` is the door UUID. Query
 * parameters are optional `from`/`to` local dates and a 1-based `page`; an
 * unparseable page falls back to `1`, and `getDoorReport` clamps it to the
 * available range.
 *
 * @param request - Supplies the date range and page query parameters.
 * @param context - Provides the awaited route `params`, including `id`.
 * @returns `200` JSON `{ range, door, history, totalInspectionsAllTime, page,
 *   pageCount }`; `404` `{ error }` for an unknown door; or the `401`/`403`
 *   JSON produced by `guarded`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return guarded(async () => {
    await requirePermission("reports:read");

    const { id } = await context.params;
    const url = new URL(request.url);
    const range = resolveDateRange({
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });
    const page = Number(url.searchParams.get("page") ?? "1") || 1;

    const report = await getDoorReport(id, range, page);
    if (!report) {
      return NextResponse.json({ error: "Door not found" }, { status: 404 });
    }

    return NextResponse.json({
      range: {
        from: range.from,
        to: range.to,
        startUtc: range.start.toISOString(),
        endUtc: range.end.toISOString(),
      },
      ...report,
    });
  });
}
