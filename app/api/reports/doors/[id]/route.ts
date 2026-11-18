import { NextResponse } from "next/server";

import { guarded, requirePermission } from "@/lib/authz";
import { getDoorReport, resolveDateRange } from "@/lib/reports";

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
